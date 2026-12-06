# ADR 0004 — 교육 시스템: 개념 시뮬레이터 + 실데이터 흐름·경로

- 상태: 채택 (2026-12-06, 2차 개발)

## 배경
2차 목표는 학생이 Kubernetes의 구조와 작동 원리(컨트롤 루프, 스케줄링, 롤링 업데이트, 노드 장애, Service 경로)를 **눈으로 보고 직접 실습**하는 것이다. 실제 클러스터는 아직 없고, 있더라도 학생 실습으로 노드를 끄거나 잘못된 이미지를 배포하는 것은 위험하다. 그렇다고 정적인 그림만으로는 "상태 변화"를 보여 줄 수 없다.

## 선택지
1. 실클러스터에서만 실습 (kac-lab 네임스페이스) — 노드 장애·스케줄 실패 재현이 어렵고 위험, 클러스터 없으면 불가
2. 정적 다이어그램/애니메이션 — 학생이 조작할 수 없고 결과가 고정
3. **브라우저 내 결정적 시뮬레이터 + 실데이터 증거를 분리해 함께 제공**

## 결정
3번. 세 층으로 나누고 출처를 항상 표시한다.

| 층 | 무엇 | 출처 표기 |
|---|---|---|
| Cube Sandbox (`packages/core/sim.ts`) | Deployment·ReplicaSet·Scheduler(Filter→Score)·kubelet·노드 수명 주기(taint 기반 축출)·EndpointSlice·kube-proxy를 틱 단위로 모델링. 학생이 scale/이미지/롤백/삭제/cordon/drain/노드 장애/selector를 조작 | `개념` (시간 압축 명시) |
| 흐름 재생 (`apps/web/src/lib/flows.ts`) | 컴포넌트 간 메시지 시퀀스. Pod 흐름은 실제 Pod를 고르면 각 단계의 Event·조건·필드를 증거로 표시 | `개념` + `관찰` |
| 토폴로지·트래픽 따라가기 (`packages/core/trace.ts`, `/api/trace`) | 실제 노드·Pod·Service 배치와 DNS→DNAT→CNI→NetworkPolicy→targetPort 경로 | `관찰`/`파생`/`개념` 단계별 |

원칙:
- 시뮬레이터의 Event reason·메시지는 실제 컴포넌트 형식을 따른다(예: `0/4 nodes are available: 3 Insufficient cpu, 1 node(s) had untolerated taint {…}`). 학생이 `kubectl describe`에서 같은 문장을 알아보게 하기 위함.
- 실제 Event로 남는 것(`Event`)과 내부 동작(`동작`)을 구분해 표시한다.
- 레슨 단계는 버튼 클릭이 아니라 **시뮬레이터 상태**로 완료 판정한다. 모든 레슨은 자기 `solve()` 힌트만으로 완료 가능함을 단위 테스트로 보장한다.
- 시뮬레이터는 결정적(난수 없음)이라 테스트·수업 재현이 가능하다.
- 실제 진단 결과(진단 센터)와 리소스 상세의 개념 섹션에서 해당 레슨으로 연결한다(`lessonForRule`, `lessonsForKind`).

## 결과
- 클러스터 없이도 배움터 전체가 동작한다(미연결 화면에서 배움터로 안내).
- 시뮬레이터는 PDB·affinity·HPA·여러 Deployment를 모델링하지 않는다. 확장은 `sim.ts`에 컨트롤러 함수를 추가하는 방식.
- 트래픽 경로는 패킷 캡처가 아니다. CNI의 실제 NetworkPolicy 적용 여부·kube-proxy 대체(eBPF) 동작은 실클러스터 확인이 필요하다.
