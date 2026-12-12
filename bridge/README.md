# Claude 연동 (GitHub 저장소를 다리로 쓰기)

플래너와 Claude가 **비공개 데이터 저장소**의 JSON 파일로 할 일을 주고받습니다.
Firebase 비밀키는 Claude에게 주지 않습니다. 기존 Firestore 데이터는 바뀌지 않고, Claude가 적은 항목만 **추가**됩니다.

```
플래너 ──(snapshot.json 저장)──▶ 데이터 저장소 ◀──(읽기)── Claude
플래너 ◀──(inbox.json 가져오기)── 데이터 저장소 ◀──(쓰기)── Claude
```

## 파일

| 파일 | 쓰는 쪽 | 내용 |
|---|---|---|
| `planner/snapshot.json` | 플래너 (선택: GitHub Actions) | 최근 14일과 이후 날짜의 할 일 전체, 그 이전의 미완료 항목(`carryover`), 백로그 |
| `planner/inbox.json` | Claude | 플래너에 넣을 새 항목 |
| `planner/imported.json` | 플래너 | 플래너가 가져간 inbox 항목 id (Claude가 inbox 정리할 때 참고) |

### inbox.json 형식

```json
{
  "version": 1,
  "items": [
    { "id": "c-20261212-01", "text": "KOITA 연차보고서 초안 확인", "to": "backlog", "priority": "high", "deadline": "2026-12-19" },
    { "id": "c-20261212-02", "text": "학생 연구수당 서류 확인", "to": "today" },
    { "id": "c-20261212-03", "text": "JVET 기고서 검토", "to": "date", "date": "2026-12-15", "time": "14:00", "end": "15:00" }
  ]
}
```

- `id`: 항목마다 고유한 값 (영문·숫자·`-_.:`). 같은 id는 한 번만 들어갑니다.
- `to`: `backlog`(기본) · `today`(가져오는 날의 오늘) · `date`(`date` 필드의 날짜)
- `priority`: `high` · `mid`(기본) · `low`
- `deadline`, `date`: `YYYY-MM-DD` / `time`, `end`: `HH:MM` (형식이 틀리면 무시)
- 가져온 항목은 플래너에서 id 앞에 `cl_`이 붙습니다.

### 삭제 요청

```json
{ "id": "del-20261212-01", "op": "delete", "target": "day", "date": "2026-12-12", "taskId": "cl_test-20261212-today" }
{ "id": "del-20261212-02", "op": "delete", "target": "backlog", "taskId": "cl_test-20261212-backlog" }
```

- 지울 항목의 **정확한 id**(`taskId`) 하나만 지정합니다. 내용으로 찾거나 여러 개를 한꺼번에 지우지 않습니다.
- `target`이 `day`이면 `date`가 꼭 있어야 하고, 그 날짜 목록에서만 찾습니다.
- 결과(`deleted` 또는 `not_found`)는 `imported.json`에 남습니다.

### 완료 요청 (할 일의 ✓와 같은 결과)

```json
{ "id": "done-20261212-01", "op": "complete", "date": "2026-12-12", "taskId": "mxkf1zdl2zvz" }
```

- 그 날짜 목록에서 정확한 id 하나를 찾아 `status: "done"`, `doneAt: "YYYY-MM-DD HH:MM"`으로 바꿉니다. 플래너에서 상태를 '완료'로 바꿀 때와 같은 값입니다.
- 이미 완료된 항목은 건드리지 않고 `already_done`으로 기록합니다. 없으면 `not_found`.

### 백로그 → 할 일 이동 요청 (백로그의 ↗와 같은 결과)

```json
{ "id": "move-20261212-01", "op": "move", "taskId": "cl_test-20261212-backlog" }
{ "id": "move-20261212-02", "op": "move", "taskId": "abc123", "date": "2026-12-15" }
```

- 백로그에서 정확한 id 하나를 찾아 할 일로 옮깁니다. `date`가 없으면 오늘, 있으면 그 날짜로 옮깁니다.
- ↗ 버튼과 똑같이 새 id를 붙이고, 우선순위와 마감일은 그대로, 상태는 `todo`로 넣은 뒤 백로그에서 뺍니다. 새 id는 `imported.json`의 `newTaskId`에 남습니다.
- 없으면 `not_found`.

삭제·완료·이동 요청은 합쳐서 한 번에 최대 10개까지 반영하고, 나머지는 다음 동기화 때 반영합니다.

## 동작 시점

- 플래너가 열리고 로그인되면: inbox 확인 → 새 항목 추가 → 스냅숏 저장
- 플래너가 열려 있는 동안: 할 일이 바뀌면 20초 뒤 스냅숏 저장, 5분마다 inbox 확인, 탭으로 돌아올 때도 확인
- 수동: `데이터 ▾ → ⟳ Claude와 지금 동기화`
- 선택: 데이터 저장소의 GitHub Actions가 매일 06:00·12:00·18:00(한국 시간)에 Firestore를 **읽어서** 스냅숏 갱신

가져온 기록은 Firestore의 새 문서 `todo:bridge`에 저장되어, 여러 기기에서 플래너를 열어도 같은 항목이 두 번 들어가지 않습니다.

## 처음 한 번 설정

1. **비공개 데이터 저장소 만들기**: 예) `aikiho/todo-planner-data` (Private). `data-repo-template/` 안의 파일을 그대로 올립니다.
2. **접근 키 만들기**: GitHub → Settings → Developer settings → Fine-grained tokens → Generate new token
   - Repository access: *Only select repositories* → 데이터 저장소 하나만
   - Permissions → Repository permissions → **Contents: Read and write**
   - 만료일은 원하는 기간으로 (만료되면 새 키를 다시 넣으면 됩니다)
3. **플래너에 넣기**: 플래너 → `데이터 ▾ → 🔗 Claude 연동 설정` → 저장소 이름, 브랜치(`main`), 키 입력 → `저장하고 동기화`
   - 키는 그 브라우저의 localStorage에만 저장됩니다. 기기마다 한 번씩 넣어 주세요.
4. **(선택) 플래너를 안 연 날에도 갱신**: 데이터 저장소 → Settings → Secrets and variables → Actions
   - `FIREBASE_SERVICE_ACCOUNT`: Firebase 콘솔 → 프로젝트 설정 → 서비스 계정 → 새 비공개 키 생성 → 받은 JSON 전체
   - `PLANNER_UID`: Firebase 콘솔 → Authentication → 사용자 목록의 본인 UID
   - Actions 탭에서 `planner-snapshot` → Run workflow로 한 번 실행해 확인
5. **Claude가 읽고 쓸 수 있게**: Claude GitHub 앱을 데이터 저장소에 설치합니다.
