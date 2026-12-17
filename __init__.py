import logging
from contextlib import nullcontext
from itertools import islice
import os
import re
import secrets
import sys
from typing import Any

from aiohttp import web
from comfy_execution.graph_utils import is_link
from server import PromptServer

MAX_SLOTS = 8
PLACEHOLDER_WILDCARD = "Select the Wildcard to add to the text"
MODE_OPTIONS = ["populate", "fixed", "reproduce"]
OUTPUT_MODES = ["separate", "combined"]


def _combine_processed_text(outputs):
    """Match String Function (pysssss), append + tidy_tags=yes, for N slots."""
    out = ", ".join(filter(None, outputs))
    out = re.sub(r"\s{2,}", " ", out)
    out = out.replace(" ,", ",")
    out = re.sub(r",{2,}", ",", out)
    return out.strip()

_wildcards_mod = None


def _get_wildcards():
    global _wildcards_mod
    if _wildcards_mod is not None:
        return _wildcards_mod

    try:
        import impact.wildcards as wildcards

        if not callable(getattr(wildcards, "process", None)):
            raise RuntimeError("[MultiWildcardSlot] Impact Pack wildcard engine is incompatible: process() is missing.")
        _wildcards_mod = wildcards
        return _wildcards_mod
    except ModuleNotFoundError as e:
        if e.name not in ("impact", "impact.wildcards"):
            raise

    # 폴더명 알파벳 순서로 Impact-Pack보다 먼저 로드된 경우 modules 경로 탐색
    custom_nodes_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    if os.path.isdir(custom_nodes_dir):
        for entry in os.listdir(custom_nodes_dir):
            if entry.lower() in ("comfyui-impact-pack", "impact-pack"):
                modules_dir = os.path.join(custom_nodes_dir, entry, "modules")
                if os.path.isdir(modules_dir) and modules_dir not in sys.path:
                    sys.path.insert(0, modules_dir)

    try:
        import impact.wildcards as wildcards

        if not callable(getattr(wildcards, "process", None)):
            raise RuntimeError("[MultiWildcardSlot] Impact Pack wildcard engine is incompatible: process() is missing.")
        _wildcards_mod = wildcards
        return _wildcards_mod
    except ModuleNotFoundError as e:
        if e.name not in ("impact", "impact.wildcards"):
            raise
        raise ImportError(
            "[MultiWildcardSlot] ComfyUI-Impact-Pack is required. "
            "Please install ComfyUI-Impact-Pack in ComfyUI/custom_nodes."
        ) from e


def _constant_text(value, prompt):
    if isinstance(value, str):
        return value
    if not is_link(value) or type(value[1]) is not int or value[1] != 0:
        return None
    source = prompt.get(value[0], {})
    if source.get("class_type") not in ("PrimitiveString", "PrimitiveStringMultiline"):
        return None
    text = source.get("inputs", {}).get("value")
    return text if isinstance(text, str) else None


def _wildcard_state(wildcards):
    """Support older Impact Pack versions without on-demand dictionaries."""
    mode_fn = getattr(wildcards, "is_on_demand_mode", None)
    on_demand = bool(mode_fn()) if callable(mode_fn) else False
    dictionary = getattr(wildcards, "wildcard_dict", None)
    if dictionary is None:
        get_dict = getattr(wildcards, "get_wildcard_dict", None)
        if callable(get_dict):
            dictionary = get_dict()
    if dictionary is None:
        get_list = getattr(wildcards, "get_wildcard_list", None)
        if not callable(get_list):
            raise RuntimeError("Impact Pack does not expose a wildcard list API.")
        tags = sorted(set(get_list()), key=str.lower)
        return tags, on_demand, len(tags)
    with (getattr(wildcards, "wildcard_lock", None) or nullcontext()):
        keys = set(dictionary)
        loaded = getattr(wildcards, "loaded_wildcards", None)
        if on_demand:
            keys.update(getattr(wildcards, "available_wildcards", {}) or {})
            keys.update(loaded or {})
        count = len(loaded) if on_demand and loaded is not None else len(dictionary)
    return [f"__{k}__" for k in sorted(keys, key=str.lower)], on_demand, count


def _preview_wildcard(tag: str, limit: int = 20) -> dict[str, Any]:
    wildcards = _get_wildcards()
    raw = (tag or "").strip()
    if raw.startswith("__") and raw.endswith("__") and len(raw) > 4:
        raw = raw[2:-2]
    normalize = getattr(wildcards, "wildcard_normalize", None)
    key = normalize(raw) if callable(normalize) else raw.replace("\\", "/").replace(" ", "-").lower()
    if not key or key.startswith("/") or ":" in key or ".." in key.split("/"):
        return {"tag": "", "total": 0, "items": [], "truncated": False}

    get_value = getattr(wildcards, "get_wildcard_value", None)
    if callable(get_value):
        values = get_value(key)
    else:
        dictionary = getattr(wildcards, "wildcard_dict", None)
        if dictionary is None:
            get_dict = getattr(wildcards, "get_wildcard_dict", None)
            if not callable(get_dict):
                raise RuntimeError("Impact Pack does not expose a wildcard preview API.")
            dictionary = get_dict()
        with (getattr(wildcards, "wildcard_lock", None) or nullcontext()):
            values = dictionary.get(key)
    if values is None:
        total, items = 0, []
    elif isinstance(values, str) or not hasattr(values, "__iter__") or not hasattr(values, "__len__"):
        total, items = 1, [str(values)]
    else:
        total = len(values)
        items = [str(x) for x in islice(values, limit)]
    return {"tag": f"__{key}__", "total": total, "items": items, "truncated": total > limit}


@PromptServer.instance.routes.get("/multi_wildcard_slot/list")
async def api_list_wildcards(request: web.Request) -> web.Response:
    try:
        tags, on_demand, loaded_count = _wildcard_state(_get_wildcards())
        return web.json_response({
            "wildcards": tags, "on_demand_mode": on_demand,
            "loaded_count": loaded_count, "total_available": len(tags),
        })
    except Exception:
        logging.exception("[MultiWildcardSlot] Unable to load wildcard list")
        return web.json_response({"error": "Unable to load Impact Pack wildcard list. See server log."}, status=503)


@PromptServer.instance.routes.get("/multi_wildcard_slot/preview")
async def api_preview_wildcard(request: web.Request) -> web.Response:
    tag = request.query.get("tag", "")
    try:
        limit = max(1, min(100, int(request.query.get("limit", "20"))))
    except ValueError:
        limit = 20
    try:
        return web.json_response(_preview_wildcard(tag, limit=limit))
    except Exception:
        logging.exception("[MultiWildcardSlot] Unable to load wildcard preview")
        return web.json_response({"error": "Unable to load wildcard preview. See server log."}, status=503)


def _find_workflow_node(workflow: dict, prompt_id: str):
    if not isinstance(workflow, dict):
        return None
    subgraphs = {
        sg.get("id"): sg.get("nodes", [])
        for sg in workflow.get("definitions", {}).get("subgraphs", [])
        if isinstance(sg, dict)
    }
    inside = workflow.get("nodes", [])
    node = None
    for part in str(prompt_id).split(":"):
        node = next((n for n in inside if str(n.get("id")) == part), None)
        if node is None:
            return None
        inside = subgraphs.get(node.get("type"), [])
    return node


def _update_workflow_metadata(workflow, updated_nodes):
    if workflow and updated_nodes:
        for node_id, updates in updated_nodes.items():
            wf_node = _find_workflow_node(workflow, node_id)
            if not wf_node:
                continue
            if "widgets_values_named" in wf_node and isinstance(wf_node["widgets_values_named"], dict):
                wf_node["widgets_values_named"].update(updates)
            wv = wf_node.get("widgets_values")
            if isinstance(wv, list) and len(wv) >= 3:
                # [mode_update, slot_count, text_1, populated_1, mode_1, select_wildcard_1, ...]
                # New UI puts output_mode first; serialized workflows retain legacy
                # positions with output_mode appended. Also accept native top-first saves.
                offset = 3 if wv and wv[0] in OUTPUT_MODES else 2
                for i in range(1, MAX_SLOTS + 1):
                    base = offset + (i - 1) * 4
                    pop_key = f"populated_{i}"
                    mode_key = f"mode_{i}"
                    if pop_key in updates and base + 1 < len(wv):
                        wv[base + 1] = updates[pop_key]
                    if mode_key in updates and base + 2 < len(wv):
                        wv[base + 2] = updates[mode_key]


def _normalize_mode(mode):
    if isinstance(mode, bool):
        return "populate" if mode else "fixed"
    return mode


def _send_feedback(client_id, node_id, widget_name, value):
    # An API request without a browser client must not broadcast to other users.
    if not client_id:
        return
    try:
        PromptServer.instance.send_sync(
            "multi-wildcard-feedback",
            {"node_id": node_id, "widget_name": widget_name, "value": value},
            client_id,
        )
    except Exception:
        logging.exception("[MultiWildcardSlot] UI feedback failed for node %s", node_id)


def onprompt_populate_multi_wildcards(json_data):
    prompt = json_data.get("prompt")
    if not isinstance(prompt, dict):
        return json_data
    updated_nodes: dict[str, dict[str, str]] = {}
    client_id = json_data.get("client_id")
    for k, v in prompt.items():
        if not isinstance(v, dict) or v.get("class_type") != "MultiWildcardSlotProcessor":
            continue
        inputs = v.get("inputs")
        if not isinstance(inputs, dict):
            continue  # ComfyUI reports invalid inputs.
        # Old API prompts lack the new required widget.
        inputs.setdefault("output_mode", "separate")
        # Normalize legacy boolean widgets even when a slot is hidden.
        for key in ["mode_update", *(f"mode_{i}" for i in range(1, MAX_SLOTS + 1))]:
            if key in inputs:
                inputs[key] = _normalize_mode(inputs[key])
        raw_count = inputs.get("slot_count", 3)
        if is_link(raw_count):
            continue  # The actual count is only known during execution.
        try:
            slot_count = max(1, min(int(raw_count), MAX_SLOTS))
        except (TypeError, ValueError, OverflowError):
            continue
        for i in range(1, slot_count + 1):
            text_key, pop_key, mode_key = f"text_{i}", f"populated_{i}", f"mode_{i}"
            try:
                mode = inputs.get(mode_key, "populate")
                if mode == "populate" and isinstance(inputs.get(pop_key), str):
                    wildcard_text = _constant_text(inputs.get(text_key, ""), prompt)
                    if wildcard_text is not None:
                        populated = (_get_wildcards().process(wildcard_text, secrets.randbits(64))
                                     if wildcard_text.strip() else "")
                        if not isinstance(populated, str):
                            raise TypeError("Impact Pack returned a non-STRING result")
                        inputs[pop_key] = populated
                        inputs[mode_key] = "reproduce"
                        updated_nodes.setdefault(k, {}).update({pop_key: populated, mode_key: "reproduce"})
                        _send_feedback(client_id, k, pop_key, populated)
                if inputs.get(mode_key) == "reproduce":
                    _send_feedback(client_id, k, mode_key, "populate")
            except Exception:
                # Keep the original inputs so runtime fallback can retry this slot.
                logging.exception("[MultiWildcardSlot] Node %s slot %d: queue population failed; will retry at execution", k, i)
    try:
        workflow = (json_data.get("extra_data", {}).get("extra_pnginfo", {}).get("workflow"))
        _update_workflow_metadata(workflow, updated_nodes)
    except Exception:
        logging.exception("[MultiWildcardSlot] Queue metadata update failed")
    return json_data


PromptServer.instance.add_on_prompt_handler(onprompt_populate_multi_wildcards)


class MultiWildcardSlotProcessor:
    @classmethod
    def INPUT_TYPES(cls):
        required: dict[str, tuple] = {
            "output_mode": (OUTPUT_MODES, {
                "default": "separate",
                "tooltip": "separate: one STRING per active slot. combined: append all active processed strings in slot order and tidy tags like String Function (append / yes).",
            }),
            "mode_update": (
                MODE_OPTIONS,
                {
                    "default": "populate",
                    "tooltip": "Updates mode for all active slots (1..slot_count).",
                },
            ),
            "slot_count": ("INT", {"default": 3, "min": 1, "max": MAX_SLOTS, "step": 1}),
        }

        mode_tooltip = (
            "populate: Before running the workflow, overwrites 'populated' with the processed result from 'text'.\n"
            "fixed: Ignores 'text' and keeps 'populated' as is (editable).\n"
            "reproduce: Operates as 'fixed' once for reproduction, then switches back to 'populate'."
        )

        for i in range(1, MAX_SLOTS + 1):
            required[f"text_{i}"] = (
                "STRING",
                {
                    "multiline": True,
                    "dynamicPrompts": False,
                    "default": "",
                    "tooltip": "Enter a prompt using wildcard syntax.",
                },
            )
            required[f"populated_{i}"] = (
                "STRING",
                {
                    "multiline": True,
                    "dynamicPrompts": False,
                    "default": "",
                    "tooltip": "Populated prompt for this slot.",
                },
            )
            required[f"mode_{i}"] = (
                MODE_OPTIONS,
                {"default": "populate", "tooltip": mode_tooltip},
            )
            required[f"select_wildcard_{i}"] = ([PLACEHOLDER_WILDCARD],)

        return {
            "required": required,
            "hidden": {"prompt": "PROMPT", "unique_id": "UNIQUE_ID", "extra_pnginfo": "EXTRA_PNGINFO"},
        }

    CATEGORY = "Multi Wildcard Processor"
    RETURN_TYPES = tuple("STRING" for _ in range(MAX_SLOTS))
    RETURN_NAMES = tuple(f"processed_text {i}" for i in range(1, MAX_SLOTS + 1))
    FUNCTION = "doit"
    DESCRIPTION = (
        "Process up to eight independent wildcard prompts using ComfyUI-Impact-Pack. "
        "Populate generates a new prompt on each queue (or at execution for linked text); "
        "Fixed uses the populated prompt; Reproduce uses it once, then returns to Populate. "
        "Choose separate outputs or combine all active slots into a single tidied STRING."
    )

    # Only the picker widgets are UI controls, not execution parameters. Allow
    # older saved picker values; let ComfyUI validate all other inputs and links.
    @classmethod
    def VALIDATE_INPUTS(cls, select_wildcard_1=None, select_wildcard_2=None,
                        select_wildcard_3=None, select_wildcard_4=None,
                        select_wildcard_5=None, select_wildcard_6=None,
                        select_wildcard_7=None, select_wildcard_8=None):
        return True

    @classmethod
    def IS_CHANGED(cls, slot_count=3, output_mode="separate", **kwargs):
        if not isinstance(slot_count, int) or isinstance(slot_count, bool):
            return float("nan")  # Linked slot_count is unavailable during cache fingerprinting.
        active_count = max(1, min(slot_count, MAX_SLOTS))
        state = [active_count, output_mode]
        for i in range(1, active_count + 1):
            raw_pop = kwargs.get(f"populated_{i}", "")
            pop_text = str(raw_pop or "")
            mode = kwargs.get(f"mode_{i}", "populate")
            # Queue-resolved slots have already switched to reproduce. A
            # remaining populate slot with a literal populated widget needs
            # runtime generation, even if the upstream STRING is cached.
            if mode is None:
                return float("nan")  # Linked mode is resolved at execution.
            if mode in ("populate", True) and (
                isinstance(raw_pop, str) or not getattr(_get_wildcards(), "is_static_text", lambda _: False)(pop_text)
            ):
                return float("nan")
            state.append((mode, pop_text))
        return tuple(state)

    def doit(self, slot_count=3, output_mode="separate", **kwargs):
        wildcards = _get_wildcards()
        if not isinstance(slot_count, int) or isinstance(slot_count, bool) or not 1 <= slot_count <= MAX_SLOTS:
            raise ValueError(f"[MultiWildcardSlot] slot_count must be an integer from 1 to {MAX_SLOTS}")
        if output_mode not in OUTPUT_MODES:
            raise ValueError(f"[MultiWildcardSlot] invalid output_mode: {output_mode!r}")
        active_count = slot_count
        outputs: list[str] = []
        prompt = kwargs.get("prompt")
        node_id = str(kwargs.get("unique_id", ""))
        node = prompt.get(node_id) if isinstance(prompt, dict) else None
        raw_inputs = node.get("inputs", {}) if isinstance(node, dict) else {}
        runtime_updates: dict[str, str] = {}

        runtime_feedback = {}
        for i in range(1, MAX_SLOTS + 1):
            if i > active_count:
                outputs.append("")
                continue
            try:
                text_key, pop_key, mode_key = f"text_{i}", f"populated_{i}", f"mode_{i}"
                pop_text = kwargs.get(pop_key, "")
                mode = _normalize_mode(kwargs.get(mode_key, "populate"))
                if mode not in MODE_OPTIONS:
                    raise ValueError(f"invalid mode: {mode!r}")
                if not isinstance(pop_text, str):
                    raise TypeError("populated input must be STRING")
                runtime_text = kwargs.get(text_key, "")
                if mode == "populate" and not is_link(raw_inputs.get(pop_key)):
                    if not isinstance(runtime_text, str):
                        raise TypeError("text input must be STRING")
                    pop_text = (wildcards.process(runtime_text, secrets.randbits(64))
                                if runtime_text.strip() else "")
                    if not isinstance(pop_text, str):
                        raise TypeError("Impact Pack returned a non-STRING result")
                    mode = "reproduce"
                    runtime_updates.update({pop_key: pop_text, mode_key: mode})
                    runtime_feedback.update({pop_key: pop_text, mode_key: "populate"})
                elif mode == "reproduce" and (is_link(raw_inputs.get("slot_count")) or is_link(raw_inputs.get(mode_key))):
                    runtime_feedback[mode_key] = "populate"
                # Preserve Impact Pack's second pass and fixed seed.
                slot_seed = secrets.randbits(64) if mode == "populate" else 0
                processed = wildcards.process(text=pop_text, seed=slot_seed)
                if not isinstance(processed, str):
                    raise TypeError("Impact Pack returned a non-STRING result")
                outputs.append(processed.strip())
            except Exception as exc:
                raise RuntimeError(f"[MultiWildcardSlot] Node {node_id or '?'} slot {i}: {exc}") from exc

        if runtime_updates:
            # Match the queue handler's saved prompt and widget state. No
            # input links are replaced: only literal populated/mode fields.
            if isinstance(node, dict):
                for key, value in runtime_updates.items():
                    if not is_link(raw_inputs.get(key)):
                        raw_inputs[key] = value
            extra_pnginfo = kwargs.get("extra_pnginfo")
            if isinstance(extra_pnginfo, dict):
                try:
                    _update_workflow_metadata(extra_pnginfo.get("workflow"), {node_id: runtime_updates})
                except Exception:
                    logging.exception("[MultiWildcardSlot] Runtime metadata update failed for node %s", node_id)
        if output_mode == "combined":
            # Keep the server output signature fixed; only index 0 is exposed in combined mode.
            outputs = [_combine_processed_text(outputs[:active_count])] + [""] * (MAX_SLOTS - 1)
        if runtime_feedback:
            # ComfyUI routes executed UI data to the correct prompt client,
            # without storing a client ID in the prompt or PNG metadata.
            return {"ui": {"multi_wildcard_feedback": [runtime_feedback]}, "result": tuple(outputs)}
        return tuple(outputs)


NODE_CLASS_MAPPINGS = {
    "MultiWildcardSlotProcessor": MultiWildcardSlotProcessor,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "MultiWildcardSlotProcessor": "Multi Wildcard Processor",
}

WEB_DIRECTORY = "./js"