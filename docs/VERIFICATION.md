# VERIFICATION — 기능별 검증 상태

상태 표기(지시서 0장): `미구현` / `구현됨(미검증)` / `자동 테스트 통과` / `실클러스터 검증 완료` / `부분 검증(제약 명시)`

> **이 VM에는 실제 Kubernetes 클러스터가 없다**. 따라서 **`실클러스터 검증 완료` 항목은 0개**다.
> "자동 테스트 통과"는 (1) 순수 로직 단위 테스트, (2) KAC HTTP API ↔ **가짜 API 서버**(`tests/fixtures/fake-kube.ts`, 샘플 CP1+W3) 통합 테스트, (3) 같은 가짜 서버에 대한 브라우저 E2E를 뜻한다.
> 가짜 서버는 REST 형태만 흉내 내며 컨트롤러·스케줄러·admission이 없다. 실클러스터 동작(예: 실제 롤아웃 진행, PDB 계산, PSA 판정)은 검증되지 않았다.

## 실행한 검증 — 4차 (2026-12-06 21:29 KST)

| 명령 | 결과 |
|---|---|
| `npm run typecheck` | 오류 0 |
| `npm test` (vitest) | 5 파일, **90개 통과**. 추가된 것: exec·연결 검사·port-forward API 통합 테스트(관리 모드 강제, kube-system 이름 확인, 셸 주입 거부, 출력이 감사 기록에 남지 않음, 127.0.0.1 포트가 실제로 응답), exec 명령 파서, RWO와 RWOP 차이, 동적 PV 이름 형식, 레슨 12종 확인 문제 유효성 |
| E2E (Playwright, 별도 인스턴스 `KAC_PORT=8013`) | **67개 검사 통과, 3회 연속 전부 통과**. 추가된 것: UI로 관리 모드 전환 후 Pod exec, 연결 검사, port-forward(열린 포트에 HTTP 요청), 토폴로지 실측 버튼, 레슨 이어 하기와 되돌리기, 확인 문제, 학습 기록, 390px 폰 메뉴 서랍, 폰 폭 4개 화면의 가로 넘침 없음. 스크린샷 59장 |
| `npm run contrast` | 21쌍 AA 통과 |
| `npm run check-refs` | 75개 응답 |

4차 중 발견·수정:
- 900px 이하에서 사이드바가 숨겨지는데 열 방법이 없어 **이동이 불가능**했다 → 메뉴 서랍 추가.
- 폰 폭에서 헤더 버튼이 넘쳤다.
- RWOP를 RWO처럼 "다른 노드만" 막았다 → 같은 노드의 두 번째 Pod도 거부하고, 스케줄러 메시지로 표시.
- 정책 행렬 설명이 프로토콜 무시를 언급하지 않았다.
- E2E 클릭 경쟁 조건(마지막 단계 완료와 동시에 버튼이 사라짐).

## 실행한 검증 — 3차 (2026-12-06 20:57 KST)

| 명령 | 결과 |
|---|---|
| `npm run typecheck` | 오류 0 |
| `npm test` (vitest) | 5 파일, **86개 통과**. 레슨 12종은 엔진 레지스트리로 모두 순회하며 `solve()`만으로 완료되는지 확인. 실험실 의미 테스트(RBAC·NetworkPolicy AND/OR·Storage Retain/Multi-Attach), `/api/netpol/matrix`·`/api/rbac/graph` 통합 테스트 포함 |
| `npm run e2e` (Playwright Chromium, sample 모드) | 54개 검사 통과. **신규 레슨 6종(taints-affinity, pdb, hpa, netpol, rbac, storage)과 rolling-update를 UI만으로 끝까지 완료**. 신규 화면 Light/Dark. 콘솔 오류 0 → `docs/verification/*.png` 52장 |
| `npm run contrast` | AA 통과 |
| `npm run check-refs` | 공식 문서 URL 75개 응답 |

3차 중 발견·수정: HPA 차트 SVG path가 메트릭 없는 구간에서 `L`로 시작해 콘솔 오류가 났다(E2E가 발견, 수정). Storage 레슨의 마지막 단계는 PVC와 Pod를 같은 틱에 지우면 보호 단계를 건너뛰었다(삭제 시점에 보호를 판정하도록 수정).

## 실행한 검증 — 2차 (2026-12-06 17:31 KST)

| 명령 | 결과 |
|---|---|
| `npm run typecheck` | 오류 0 |
| `npm test` (vitest) | 4 파일, **68개 통과** — core 31, API 통합 14, 시뮬레이터·레슨 15, 트래픽 경로·Pod 분류 8 |
| `npm run e2e` (Playwright Chromium, sample 모드) | 25개 화면 Light + 6개 화면 Dark, 흐름 8개 통과(아래), 콘솔 오류·예상 밖 HTTP 오류 0 → `docs/verification/*.png` 37장 |
| `npm run contrast` | 토큰 21쌍 WCAG AA 통과 |
| `npm run check-refs` | 공식 문서 URL 75개 응답 (첫 실행에서 4개 timeout → 재실행 시 전부 ok) |

2차 E2E 흐름: 롤링 업데이트 레슨을 UI만으로 끝까지 완료 · 샌드박스 노드 장애 → NotReady + TaintManagerEviction · 토폴로지 트래픽 db-0→web "도달 가능" · locked→web "DNS 질의가 차단됨" · 흐름 재생에서 실제 Pod의 Scheduled Event 증거 표시 (+ 1차의 읽기 전용 차단, dry-run diff, Service 선택 강조)

## 실행한 검증 — 1차 (2026-12-06 17:07 KST)

| 명령 | 결과 |
|---|---|
| `npm run typecheck` | 오류 0 |
| `npm test` (vitest) | 2 파일, **45개 통과** — core 31, API 통합 14 |
| `npm run e2e` (Playwright Chromium, sample 모드) | 21개 화면 Light + 4개 화면 Dark 렌더링, 흐름 3개 통과, 콘솔 오류·예상 밖 HTTP 오류 0 → 스크린샷 `docs/verification/*.png` |
| `npm run contrast` | 토큰 21쌍 WCAG AA 통과 |
| `npm run check-refs` | 공식 문서 URL 68개 모두 응답(앵커는 미검사) |

## 기능별 상태

| 영역 | 기능 | 상태 | 근거 / 제약 |
|---|---|---|---|
| 연결 | kubeconfig 로드(읽기 전용), context 전환, 자격 증명 비노출 | 자동 테스트 통과 | api.test: session에 토큰 미포함, context 전환 시 읽기 모드 복귀. exec 플러그인·클라이언트 인증서는 **실클러스터 미검증** |
| 연결 | API Discovery(CRD 포함), 미설치 API 표시 | 자동 테스트 통과 | Gateway API 미설치 → `not_served` 화면 |
| 보안 | 토큰 쿠키, Host/Origin 검사, CSRF 헤더 | 자동 테스트 통과 | 401/421/403 |
| 보안 | 읽기 전용 기본, 관리 모드, 영향 큰 작업 이름 확인(428) | 자동 테스트 통과 | 삭제·scale 0·drain |
| 보안 | 감사 기록(Secret 값 미기록), Secret 마스킹·명시적 표시 | 자동 테스트 통과 | audit.jsonl에 값 없음 확인 |
| 보안 | 권한 인식(SSRR로 버튼 비활성, 403 원문 표시) | 자동 테스트 통과 | 읽기 전용 가짜 자격 증명으로 403 확인. 실 RBAC 미검증 |
| 개요 | 버전·노드 역할(라벨/taint)·CNI/kube-proxy/DNS/Metrics/StorageClass/Ingress/Gateway/ServiceCIDR 감지, /readyz, static Pod·Lease | 자동 테스트 통과 | 샘플은 kubeadm 형태. 관리형·Cilium kube-proxy 대체 등은 단위 테스트만 |
| 개요 | 구축 가이드(읽기 전용) | 구현됨(미검증) | 안내 문서 |
| 워크로드 | 목록·상세(공통 8단 구조), 실시간 갱신(watch→SSE) | 자동 테스트 통과 | watch 재연결·410 재동기화 로직은 **실클러스터 미검증**(가짜 서버는 410 미발생) |
| 워크로드 | SSA 생성·수정, dry-run, diff, PSA Warning 표시 | 자동 테스트 통과 | 가짜 서버의 apply는 단순 병합 — 실제 SSA 필드 소유권·409 충돌은 **미검증** |
| 워크로드 | scale, rollout restart, rollback(이전 RS 템플릿 패치), 삭제(Background) | 자동 테스트 통과 | 실제 롤아웃 진행은 컨트롤러가 없어 미검증 |
| 워크로드 | Pod 로그(컨테이너 선택, previous, follow) | 자동 테스트 통과 | |
| 워크로드 | exec(한 번 실행)·port-forward | 자동 테스트 통과 (4차) | 대화형 TTY 터미널은 미구현. 아래 4차 행 참조 |
| 노드 | conditions·allocatable·taint·Lease, cordon/uncordon | 자동 테스트 통과 | |
| 노드 | drain 미리보기(kubectl 규칙)·실행(Eviction API, 429=PDB 거부 표시) | 자동 테스트 통과 | 가짜 서버의 PDB 판정은 단순화. 429 재시도는 하지 않고 결과로 표시 |
| 노드 | Node log query | 부분 검증(제약 명시) | 비활성 시 안내 경로만 검증. 실제 로그 조회는 미검증 |
| 노드 | 노드 진단 Pod(kubectl debug node) | **미구현** | 안내만 |
| 관계 | 관계 그래프(소유·nodeName·볼륨·EndpointSlice·Ingress·HTTPRoute·RBAC·HPA·PDB·NetworkPolicy), 누락 참조, 이웃 탐색 | 자동 테스트 통과 | 400노드 초과 시 상위만 표시 |
| 네트워크 | 3계층 뷰, 출처 표기, hostNetwork, 듀얼스택 필드, DNS 이름/Headless Pod DNS, 개념 접근 경로 | 자동 테스트 통과 | 듀얼스택은 필드 처리만, 실 듀얼스택 미검증 |
| 네트워크 | NetworkPolicy 선택·트래픽 평가(이름 포트, ipBlock, ns selector) | 자동 테스트 통과 | 스펙 평가만. 실제 적용 여부는 CNI 의존(화면에 명시) |
| 네트워크 | 실제 연결성 검사 | 자동 테스트 통과 (4차) | 임시 Pod 대신 출발 Pod 안의 도구 사용(ADR 0006) |
| 진단 | 규칙 13종(Pending·ImagePull·CrashLoop·OOM·ConfigError·Readiness·selector·rollout·replicas·PVC·Node·NetworkPolicy·requests 초과) | 자동 테스트 통과 | 이벤트 문구는 실제 kubelet/scheduler 메시지 형식 기준 — 버전별 문구 차이는 실클러스터에서 확인 필요 |
| 진단 | 이벤트 자체 보관(TTL 이후) | 구현됨(미검증) | 메모리 보관, 재시작 시 소실 |
| 운영 | Metrics API(v1 우선, v1beta1), 미설치 안내 | 부분 검증(제약 명시) | 미설치 경로만 검증 |
| 구성·보안 | ConfigMap, Secret, SA, RBAC 목록, AccessReview(SSAR/SAR), PSA 수준 | 자동 테스트 통과 | |
| 교육 | 동등 kubectl 명령, 개념 설명(입문/운영 밀도), 공식 문서 링크, "실제로 일어난 일" 타임라인 | 자동 테스트 통과 | 화면 렌더링 수준 |
| 디자인 | Light/Dark, AA 대비, Cube 마스코트·자체 심볼 | 자동 테스트 통과 | 대비 스크립트 + 스크린샷 |
| CKA Lab | 확장 인터페이스·설계 문서 | 구현됨(미검증) | 문제 미구현(범위 외) |
| **2차 · 교육** | Cube Sandbox 시뮬레이터(Deployment/RS/Scheduler/kubelet/노드 수명 주기/EndpointSlice/kube-proxy) | 자동 테스트 통과 | 개념 모델 — 실클러스터 대조 대상 아님. 동작 근거는 ADR 0004 |
| 2차 · 교육 | 가이드 레슨 6종(자가 치유, 스케줄링, 롤링 업데이트·롤백, 노드 장애, Service/EndpointSlice, cordon/drain) — 상태 기반 완료 판정, 진행 저장 | 자동 테스트 통과 | 레슨마다 완료 가능성 단위 테스트 + 롤링 업데이트는 브라우저로 끝까지 완료 |
| 2차 · 교육 | 흐름 재생(Pod 생성 11단계, Service 요청 7단계) + 실제 Pod 증거(Event·조건·필드) | 자동 테스트 통과 | 샘플 Pod로 검증. 실클러스터 Event 보존 기간·조건(PodReadyToStartContainers) 버전 차이는 **실클러스터 미검증** |
| 2차 · 교육 | 진단 결과·리소스 개념 → 관련 레슨 연결 | 자동 테스트 통과 | 화면 렌더링 수준 |
| **2차 · 시각화** | 클러스터 토폴로지(CP·노드·에이전트·Pod 역할/네임스페이스, Service 가상 계층, 엔드포인트 연결선, 문제·격리 강조) | 자동 테스트 통과 | Pod 역할 분류는 라벨·이름 기반 파생값. 관리형 클러스터(CP Pod 비노출)·대규모(수백 Pod) 표시는 **실클러스터 미검증** |
| 2차 · 시각화 | 트래픽 따라가기(`/api/trace`: DNS → DNAT → CNI → NetworkPolicy → targetPort, DNS Egress 차단 감지, 엔드포인트 선택) | 자동 테스트 통과 | 스펙 기반 경로 설명이며 패킷 캡처 아님. kube-proxy 대체(Cilium 등)·실제 정책 적용은 **실클러스터 미검증** |
| 2차 · UX | 페이지 코드 분할(배움터·토폴로지·네트워크·관계도·YAML), 미연결 시 배움터 안내, reduced-motion 대응 | 자동 테스트 통과 | |
| **3차 · 교육** | 시뮬레이터 확장: taint/toleration(Equal/Exists, effect), nodeSelector(템플릿 변경 → 새 RS), NoExecute 축출, 결합 FailedScheduling 메시지 | 자동 테스트 통과 | 개념 모델. 필터 순서와 메시지 형식은 공식 문서 기준. **실클러스터 대조 미실시** |
| 3차 · 교육 | PDB + drain(Eviction API, 429 재시도, 비자발적 중단은 미적용) | 자동 테스트 통과 | unhealthyPodEvictionPolicy 기본값(IfHealthyBudget)만 모델링 |
| 3차 · 교육 | HPA(공식, 10% 허용 오차, 확대 정책, 축소 안정화 창 10틱≈300초, min/max 제한, 이력 차트) | 자동 테스트 통과 | 부하→CPU 환산은 실습용 가정. 준비 중 Pod·메트릭 누락 보수 규칙 미모델링 |
| 3차 · 교육 | NetworkPolicy 실험실(정책 라이브러리 8종, YAML 직접 작성, 그래프·표, 판정 이유) | 자동 테스트 통과 | 실클러스터용과 같은 평가 코드. 실제 차단은 CNI 의존 → **실클러스터 미검증** |
| 3차 · 교육 | RBAC 실험실(SA·사용자·그룹, Role/ClusterRole/바인딩, 서브리소스, resourceNames, roleRef 불변, can-i 명령) | 자동 테스트 통과 | RBAC 규칙만 평가(다른 인가기 제외). 실제 API Server SAR 결과와 대조 **미실시** |
| 3차 · 교육 | Storage 실험실(정적/동적, 기본 클래스, WFFC, 데이터 지속성, Delete/Retain, pvc-protection, Multi-Attach) | 자동 테스트 통과 | 개념 모델. CSI 실제 동작 **실클러스터 미검증** |
| 3차 · 통합 | `/api/netpol/matrix` → 네트워크 화면 정책 연결 행렬(CNI 지원 여부 표시), `/api/rbac/graph` → 권한 조회 RBAC 관계도(없는 역할 강조, 읽기 권한 없는 부분 표시), 진단(taint/selector Pending → taints 레슨, netpol-deny → netpol, PVC 규칙 → storage), 종류별 레슨(HPA, PDB, NetworkPolicy, PV/PVC/SC, RBAC 종류) | 자동 테스트 통과 | 가짜 API 서버 기준. 대규모 RBAC(수백 바인딩) 표시 성능 **미검증** |
| 3차 · UX | 코치 마크(할 일 컨트롤 강조), 레슨 진행 막대, 트랙별 허브, 시뮬레이터와 실제의 차이 표, 레슨별 "실제 클러스터에서 보기"·주의 사항, 1200/700px 반응형, Dark | 자동 테스트 통과 | 768px 이하 화면은 사이드바 숨김 상태에서 육안 확인만 함 |
| **4차 · 관리** | Pod exec(한 번 실행, TTY 없음), 연결성 검사(Pod 안의 nc/bash/wget/curl), port-forward(127.0.0.1, 최대 10개) | 자동 테스트 통과 | 가짜 서버의 WebSocket v4 기준. **실제 API Server(v5 협상, 프록시 경유 업그레이드), 실제 이미지별 도구 유무, 실제 NetworkPolicy 차단의 실측은 실클러스터 미검증** |
| 4차 · 관리 | 토폴로지 "실제로 연결해 보기"(예측 대 실측 비교) | 자동 테스트 통과 | 샘플 db-0은 도구 없음(no-tool) 경로로 검증 |
| 4차 · 교육 | 레슨 이어 하기(브라우저 저장), 되돌리기(최대 30회), 처음부터, 확인 문제 24개, 학습 기록·내보내기·초기화 | 자동 테스트 통과 | localStorage라 브라우저마다 따로 저장. 여러 학생이 KAC 하나를 함께 쓰는 경우는 미지원 |
| 4차 · 교육 | 실험실 자유 입력: RBAC 직접 묻기(can-i)·YAML, Storage PVC/Pod 직접 만들기(클래스·접근 모드·노드) | 자동 테스트 통과 | 화면 렌더링과 엔진 단위 테스트 |
| 4차 · UX | 폰(390px)·태블릿(768px) 메뉴 서랍, 아이콘 헤더, 가로 넘침 없음 | 자동 테스트 통과 | 폰 폭 4개 화면 자동 검사. 나머지 화면은 육안 확인만 함 |

## 실클러스터 검증 절차 (클러스터 준비 후)
1. `KAC_KUBECONFIG=<path> npm start` → 개요 점검 결과를 `kubectl get nodes -o wide`, `kubectl get ds -A`, `kubectl get --raw='/readyz?verbose'`와 대조
2. 관리 모드에서 `kac-verify` 네임스페이스에 "YAML 적용" 템플릿 적용 → `kubectl get deploy,rs,pod,svc,endpointslice -n kac-verify`로 대조
3. 장애 재현(존재하지 않는 이미지, 64Gi requests, selector 불일치, 없는 ConfigMap, 없는 StorageClass PVC, deny-all NetworkPolicy) → 진단 센터 결과와 `kubectl describe` 대조
4. 정리: `kubectl delete ns kac-verify` → `kubectl get all -A -l app.kubernetes.io/managed-by=hacknyang-kac`가 비어 있는지 확인
5. 결과를 이 문서에 일시·클러스터 버전·명령·출력 요약과 함께 기록. 이 절차의 스크립트화는 다음 단계 작업
