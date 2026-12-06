# CKA Practice Lab — 확장 설계 (이번 단계: 설계·인터페이스만)

인터페이스 초안: `packages/lab/types.ts`. 22개 문제는 구현하지 않았다.

## 1. 시나리오 정의 형식
| 필드 | 의미 |
|---|---|
| `id`, `title`, `domain`, `minVersion` | 메타데이터 (CKA 커리큘럼 영역) |
| `prerequisites` | `analyzeCluster().checks`의 점검 ID와 요구 상태 (예: `metrics: ok`, `netpol: ok`) — 미충족 시 시작 불가와 이유 표시 |
| `clusterScoped` | 시나리오가 만들거나 바꾸는 클러스터 범위 리소스(ClusterRole, StorageClass, Node 라벨·taint 등) 사전 선언 |
| `setup` | 준비 manifest(다중 문서 YAML). KAC의 `/api/apply`(SSA, field manager `hacknyang-kac`)로 적용 |
| `task` | 과제 설명(markdown) |
| `checks` | 검증 함수 목록 — KAC 스냅샷·관계 그래프·진단 결과를 입력으로 받아 `{pass, evidence}` 반환 |
| `reset` | `delete-owned` — 소유 라벨이 붙은 객체만 삭제 |

## 2. 수명 주기
`idle → preparing(전제 점검 → 충돌 점검 → setup 적용) → ready(과제 표시) → 사용자 실습(kubectl 또는 KAC) → verifying(checks 실행) → passed/failed → resetting → idle` (재시도는 새 `attempt` 라벨로 반복)

## 3. 격리 규칙
- 네임스페이스: `kac-lab-<scenario>` 전용 (`labNamespace()`), 모든 객체에 `LAB_LABELS(scenario, attempt)` 라벨.
- 클러스터 범위 리소스: `clusterScoped`에 선언된 것만 허용. 준비 전에 같은 이름이 이미 있고 소유 라벨이 없으면 **충돌 경고 후 중단**(덮어쓰지 않음). Node 변경(라벨·taint·cordon)은 원래 값을 annotation에 기록하고 reset에서 복원.
- 초기화: 라벨 셀렉터 `lab.hacknyang.io/scenario=<id>`로 조회한 객체만 삭제하고, 삭제 후 0개인지 재조회로 확인.
- 실행은 기존 KAC 안전장치를 그대로 따름: 관리 모드 필요, 감사 기록, 영향 큰 작업 이름 확인.

## 4. 검증 로직 재사용
- 상태: `podView()` (Ready, 재시작, waiting reason)
- 관계: `buildGraph()` + `neighborhood()` (예: "Service가 Ready 엔드포인트 2개 이상을 가리킨다")
- 진단: `diagnose()` 결과에 특정 rule이 **없음**을 통과 조건으로 사용 (예: `service-selector` 미검출)
- 네트워크: `evaluateTraffic()` (정책 기준) + 선택적 실제 연결성 검사(아래 미구현 항목)

## 5. 남은 결정
- 실제 연결성 검사(임시 진단 Pod 실행·정리) — KAC 본체 기능으로 먼저 구현 후 Lab에서 재사용
- kubeadm 업그레이드·etcd 백업 같은 노드 수준 문제는 API만으로 검증 불가 → 별도 영역(기본 비활성) 필요
