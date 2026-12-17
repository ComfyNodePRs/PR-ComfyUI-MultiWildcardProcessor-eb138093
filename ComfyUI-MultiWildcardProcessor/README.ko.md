# Multi Wildcard Processor

[English README](README.md)

ComfyUI에서 Impact Pack의 와일드카드 엔진을 사용하는 다중 슬롯 프롬프트 처리 노드입니다.

## 설치

ComfyUI와 [ComfyUI-Impact-Pack](https://github.com/ltdrdata/ComfyUI-Impact-Pack)을 먼저 설치합니다. 이 저장소를 `ComfyUI/custom_nodes/ComfyUI-MultiWildcardProcessor/`에 복제하거나 압축을 풀고 ComfyUI를 재시작합니다. 기존 설치가 있다면 중복 폴더를 만들지 마세요. 별도 pip 패키지 설치는 필요하지 않습니다.

## 기능과 사용법

- `slot_count`: 1~8개의 슬롯을 사용합니다.
- `separate`: 슬롯별 STRING을 출력합니다.
- `combined`: 활성 슬롯의 결과를 순서대로 쉼표로 결합하고 공백을 정리합니다.
- `populate`: 실행할 때 입력 프롬프트에서 와일드카드를 처리합니다.
- `fixed`: populated 값을 사용합니다.
- `reproduce`: populated 값을 한 번 사용한 뒤 Populate로 돌아갑니다.
- `mode_update`: 활성 슬롯 전체의 모드를 변경합니다.
- 폴더형 와일드카드 검색 및 마우스 오버 미리보기, 외부 STRING 입력을 지원합니다.

출력 모드를 combined로 전환하거나 슬롯 수를 줄이면 제거된 출력 소켓의 연결도 삭제됩니다. 원래 모드로 돌아가더라도 삭제된 연결은 자동 복원되지 않습니다. 고유 노드 클래스 ID는 `MultiWildcardSlotProcessor`입니다.

## 예제

`examples/combined.json`, `examples/separate.json`을 불러오면 기본 PreviewAny 노드로 결과를 확인할 수 있습니다. 예제에는 개인 프롬프트나 모델이 포함되지 않습니다. 이름 있는 와일드카드 파일은 Impact Pack에 별도로 준비하세요. 실제 ComfyUI UI 호환성은 설치 후 확인이 필요합니다.

문제가 있다면 콘솔의 `[MultiWildcardSlot]` 로그를 확인하거나 Impact Pack을 업데이트하고 브라우저를 새로 고침하세요. 상세 동작 및 검증 범위는 영문 README를 참고하세요.

## 출처

Impact Pack의 와일드카드 엔진과 ComfyUI-Custom-Scripts의 문자열 정리 로직을 활용합니다. `THIRD_PARTY_NOTICES.md` 및 `LICENSE`를 참고하세요.
