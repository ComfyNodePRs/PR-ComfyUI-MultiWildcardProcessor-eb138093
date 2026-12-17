# 공개 전 설정 (Maintainer checklist)

이 패키지는 공개 전 검토용 초안입니다. 아직 GitHub/Registry에 게시되지 않았습니다.

1. `pyproject.toml`의 `YOUR_GITHUB_USERNAME`, `YOUR_PUBLISHER_ID`를 본인 값으로 교체하세요. `multi-wildcard-processor` Registry ID가 사용 가능한지 확인하세요. 버전 1.0.0은 제안값입니다.
2. 라이선스는 Impact Pack(GPL-3.0)과 직접 연동하는 구조를 고려하여 GPL-3.0 전문을 후보로 포함했습니다. 공개 전 본인 코드의 권리, 수정/차용 코드의 원본 및 저작권 고지, 라이선스 선택을 확인하고 승인하세요. MIT 로직의 원문 고지는 THIRD_PARTY_NOTICES.md에 포함했습니다. 다른 출처의 코드를 사용했다면 추가 고지를 보존하세요. 최종 선택이 달라지면 LICENSE와 pyproject.toml을 함께 수정하세요.
3. GitHub에 `ComfyUI-MultiWildcardProcessor` 저장소를 생성하고, 이 폴더의 내용 전체(숨김 파일 포함)를 커밋하세요. 처음에는 Private으로 만들어 검토할 수 있습니다. 예제 2개 및 실제 Impact Pack 환경에서 별도/통합, 링크된 STRING, 모드 전환, 저장/복원을 테스트하세요.
4. https://registry.comfy.org/ 에서 Publisher 생성, 발급 API Key는 GitHub Settings > Secrets and variables > Actions > New repository secret에 `REGISTRY_ACCESS_TOKEN`으로 저장하세요. 키를 코드나 채팅에 붙여넣지 마세요.
5. 공개 준비가 끝난 뒤 저장소를 Public으로 전환하고 Actions > Publish to Comfy Registry > Run workflow로 최초 게시하세요. 이후 main의 pyproject.toml 버전 변경 시 자동 게시됩니다. 초기 커밋에서 설정이나 secret이 없으면 Action이 실패할 수 있으므로 설정 후 수동 재실행하세요.
6. Registry 등록 후 Manager로 새 설치를 테스트하고, 노드를 새 워크플로우로 저장하여 cnr_id가 정확히 기록되는지 확인하세요. 기존 JSON에 cnr_id가 없으면 Manager가 자동 탐지하지 못할 수 있습니다. 기존 워크플로우를 다시 저장하고 확인하세요.

공식 안내: https://docs.comfy.org/registry/publishing 및 https://docs.comfy.org/registry/specifications
