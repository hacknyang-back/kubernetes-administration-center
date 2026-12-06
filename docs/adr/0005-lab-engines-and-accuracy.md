# ADR 0005 — 실습 엔진 4종과 교육 정확성 원칙

- 상태: 채택 (2026-12-06, 3차 개발)

## 배경
3차 목표는 NetworkPolicy·Storage·RBAC·HPA·Scheduling·PDB를 배움터에서 직접 조작하며 배우게 하는 것이다. 2차 시뮬레이터(ADR 0004)는 Deployment 하나의 컨트롤 루프만 다뤘다. 주제마다 성격이 다르다. 스케줄링·PDB·HPA는 **시간에 따라 변하는** 컨트롤러 동작이고, NetworkPolicy·RBAC는 **정적 규칙 평가**다. 그리고 KAC에는 이미 실클러스터 분석용 NetworkPolicy 평가 코드가 있다.

## 결정
1. **엔진 레지스트리** (`packages/core/engines.ts`): `{ init, act, tick? }`. 레슨에 `engine`을 지정하면 같은 LessonPlayer와 같은 완료 판정, 같은 "보여 주기"와 같은 단위 테스트(모든 레슨을 `solve()`만으로 완료)를 그대로 쓴다.

   | 엔진 | 파일 | 성격 | 출처 표기 |
   |---|---|---|---|
   | cluster | `sim.ts` (확장) | taint/toleration, nodeSelector, NoExecute 축출, Eviction API + PDB(429 재시도), HPA(공식·10% 허용 오차·확대 정책 max(×2,+4)·축소 안정화 창) | 개념 |
   | netpol | `netpol-lab.ts` | 실제 NetworkPolicy 객체를 **실클러스터용과 같은 `evaluateTraffic`**으로 판정 | 파생 |
   | rbac | `rbac.ts` | RBAC 인가기 규칙(합집합, RoleBinding의 네임스페이스 한정, resourceNames, 서브리소스, SA 그룹, roleRef 불변) | 파생 |
   | storage | `storage-sim.ts` | 기본 StorageClass admission, 가장 작은 PV 바인딩, 동적 프로비저닝, WaitForFirstConsumer와 selected-node, pvc-protection, Delete/Retain, RWO Multi-Attach | 개념 |

2. **실클러스터 재사용**: `rbacGraph`는 `/api/rbac/graph` → 권한 조회 화면의 관계도에, `evaluateTraffic`은 `/api/netpol/matrix` → 네트워크 화면의 연결 행렬에 그대로 쓴다. 실험실과 실제 화면이 같은 코드로 판정하므로 배운 내용이 실제 판단과 어긋나지 않는다.

3. **정확성 원칙**
   - Event reason과 메시지는 실제 문자열을 따른다. 예: `Cannot evict pod as it would violate the pod's disruption budget.`, `New size: N; reason: cpu resource utilization (percentage of request) above target`, `node(s) didn't match Pod's node affinity/selector`, `waiting for first consumer to be created before binding`, `Multi-Attach error for volume`.
   - 스케줄러 필터 순서: NodeUnschedulable → TaintToleration → NodeAffinity → NodeResourcesFit. 모든 Pod에 붙는 기본 not-ready/unreachable toleration(DefaultTolerationSeconds)도 반영한다.
   - **시간 압축과 단순화는 `SIMPLIFICATIONS` 표 하나로 관리**한다. 배움터 허브에 표로 보여 준다. 레슨마다 `caveats`(실제와 다른 점, 실제 확인 방법)와 `real`(같은 개념을 실제 클러스터에서 볼 화면)을 둔다.
   - 실험실 판정은 "파생"이다. NetworkPolicy는 CNI가 지원해야 실제로 차단되고(행렬에 CNI 감지 결과를 표시), RBAC는 다른 인가기(Node, Webhook)를 반영하지 않는다. 최종 기준은 AccessReview이며 화면에 명시한다.

4. **UX**: 레슨 단계의 `coach` 키에 해당하는 `[data-coach]` 컨트롤이 박동해, 글을 읽지 않아도 무엇을 누를지 알 수 있다. 허브는 트랙(컨트롤 루프, 스케줄링, 네트워크, 스토리지, 보안, 운영)별 진행 막대로 구성한다.

## 결과
- 레슨 6 → 12. 모든 레슨은 단위 테스트(엔진 레지스트리 순회)와 브라우저 E2E로 끝까지 완료되는 것이 확인됐다.
- 모델링하지 않은 것: PreferNoSchedule, Pod (anti-)affinity, topologySpread, 우선순위와 선점, HPA의 not-ready 및 메트릭 누락 보수 규칙, 여러 메트릭, VolumeSnapshot, 볼륨 확장, Aggregated ClusterRole, 바인딩 escalate/bind 검사, NetworkPolicy의 ipBlock 실습(평가기 자체는 지원).
- 실클러스터 대조(같은 매니페스트를 실제 클러스터에 적용해 결과 비교)는 아직 하지 않았다 → 4차 과제.
