# ADR 0001 — 기술 스택과 아키텍처

- 상태: 채택 (2026-12-06)

## 배경
KAC는 실제 클러스터를 관리하는 웹 GUI이며 Suite의 DAC(Node/Fastify/React)와 디자인·운영 방식을 공유해야 한다. 판단 기준: 공식 클라이언트 성숙도(인증 플러그인·watch·SSA), 새 Ubuntu VM 재현성, 의존성 최소화, CRD·진단 규칙·Lab 확장성.

## 선택지
1. Go(client-go) 백엔드 + React — client-go가 가장 성숙하지만 이 VM에 Go 없음(전역 설치 필요), DAC와 언어 분리
2. Python(kubernetes-client) + React — 런타임은 있으나 watch/SSA 사용성이 낮음
3. **Node 26 + Fastify + @kubernetes/client-node(인증만) + React/Vite** — DAC와 같은 스택, Node는 이미 설치됨

## 결정
3번. 단, 공식 JS 클라이언트는 **kubeconfig 해석과 인증(인증서·토큰·exec 플러그인)** 에만 쓰고, 요청은 얇은 REST 계층(`apps/server/lib/kube.ts`)으로 직접 보낸다. 이유: 모든 리소스(CRD 포함)를 API Discovery 결과로 동일하게 다루고, dry-run·SSA·patch 타입·Warning 헤더·스트리밍(로그·watch)을 그대로 제어하기 위해서다.

구조:
- `packages/core/` — 클러스터 없이 테스트 가능한 순수 로직: Pod 상태 해석, 관계 그래프, 네트워크 3계층, NetworkPolicy 평가, 진단 규칙, drain/rollback 계획, 클러스터 감지, 공식 문서 URL(단일 출처)
- `apps/server/` — Fastify API, kube 전송 계층, Discovery, 스냅샷(병렬 조회), 감사 기록
- `apps/web/` — React 19 SPA. 그래프·네트워크 시각화는 의존성 없는 SVG/CSS
- `tests/fixtures/` — 샘플 클러스터 + 가짜 API 서버 (UI·통합 테스트 전용, UI에 "샘플" 배너)

## 결과
- 리소스 종류 추가 = `packages/core/kinds.ts` 항목 추가, 진단 규칙 추가 = `RULES` 배열에 추가, 문서 링크 = `refs.ts`
- 실시간 갱신은 서버가 watch를 SSE로 중계(bookmark, 재연결, 410 재동기화)
- 그래프 라이브러리 미사용 → 수백 노드 이상은 네임스페이스·깊이 필터로 제한(상위 400개 표시)
