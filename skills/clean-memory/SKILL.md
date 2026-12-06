---
name: clean-memory
description: "이 프로젝트의 Crabshell 메모리 폴더(.crabshell/memory)에서 쓰지 않는 파일과 끝난 저장 작업을 목록으로 보여 주고, 사용자 확인 뒤 백업 폴더로 옮겨 정리합니다(영구 삭제 없음). 사용자 전용."
disable-model-invocation: true
---

## Paths

- `{NODE_PATH}`: the absolute path in your context's "Node.js Path" section; without one, use `node`.
- `{SCRIPTS_PATH}`: this skill's base directory without `/skills/clean-memory`, plus `/scripts`.
- `{PROJECT_DIR}`: the path after `Project root:` in the Project Root Anchor section; without one, use the current working directory.

# Clean Crabshell Memory

이 스킬은 이 프로젝트의 `.crabshell/memory/` 폴더에서 현재 Crabshell 스크립트가 쓰지 않는 파일, `.bak` 백업 사본, 끝난 저장 작업(`delta-jobs/`)을 찾아 `.crabshell/backup/<YYYYMMDD_HHMMSS>/memory/`로 옮깁니다. 아무것도 영구 삭제하지 않으며, 확인 뒤 30일 지난 세션 파일 묶기도 함께 실행합니다.

## Step 1: 정리 대상 목록 확인 (읽기 전용)

인자 없이 실행해 옮길 것, 남길 것, 30일 지난 세션 묶기 대상을 보여 줍니다:

```bash
"{NODE_PATH}" "{SCRIPTS_PATH}/clean-memory.js" --project-dir="{PROJECT_DIR}"
```

- `None (없음)`이 나오거나 `.crabshell/memory` 폴더가 없다고 나오면 사용자에게 알리고 끝냅니다.
- 옮길 대상이 있으면 전체 목록을 사용자에게 보여 주고 `"확인"`을 요청합니다.

## Step 2: 사용자 확인 뒤 백업 폴더로 옮기기

사용자가 명시적으로 확인한 뒤에만 실행합니다:

```bash
"{NODE_PATH}" "{SCRIPTS_PATH}/clean-memory.js" 확인 --project-dir="{PROJECT_DIR}"
```

백업 폴더 경로, 옮긴 개수, 30일 지난 세션 묶기 결과를 사용자에게 보고합니다.
