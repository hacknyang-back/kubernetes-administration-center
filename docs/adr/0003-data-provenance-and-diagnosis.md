# ADR 0003 — 데이터 출처 표기와 진단 원칙

- 상태: 채택 (2026-12-06)

## 결정
- 모든 시각화 값은 `observed`(API에서 읽음) / `derived`(KAC 계산) / `concept`(교육 도식) / `unknown`(미확인) 중 하나로 표시한다 (아이콘+선 스타일+텍스트, 색에만 의존하지 않음).
- 관계 그래프의 엣지는 소스를 가진다: ownerReferences·nodeName·볼륨 참조·EndpointSlice targetRef·backendRefs·RBAC subject = observed, selector 매칭(PDB, NetworkPolicy, EndpointSlice 없는 Service) = derived.
- 조회하지 못한 리스트(403·미설치)는 그래프에서 "없음"으로 판단하지 않고 `unavailable`로 보고한다.
- Service VIP는 별도의 "가상" 층으로 그리고, 접근 경로 도식은 항상 "개념 도식"으로 표시한다.
- 진단은 근거(이벤트 원문·조건·필드)가 원인을 직접 말할 때만 `confirmed`, 그 외 `possible`. 근거가 없으면 이벤트 TTL(1시간) 한계를 명시한다. WaitForFirstConsumer Pending은 정상(info)으로 분류한다.
- CNI·kube-proxy 모드·cluster domain은 증거와 함께 "추정"으로 표시하고, NetworkPolicy는 "작성됨"과 "적용됨"을 구분한다.
