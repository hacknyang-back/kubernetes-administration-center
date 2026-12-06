![HackNyang KAC와 로봇 고양이 Cube](docs/images/kac.svg)

# HackNyang KAC · 쿠버네티스 관리센터

**“이 Service로 보낸 요청은 어느 Pod에 도착할까?”** KAC는 노드 배치, Service의 엔드포인트, NetworkPolicy 판정을 한 화면에 연결합니다. 운영 화면에서 발견한 질문을 **Cube 배움터**로 가져가 정책과 리소스를 직접 바꾸며 실험할 수 있습니다.

[샘플로 시작하기](#샘플로-시작하기) · [클러스터 토폴로지](#클러스터-토폴로지) · [Cube 배움터](#cube-배움터) · [검증 범위](#검증-범위)

> **실제 Kubernetes 클러스터 검증은 아직 진행하지 않았습니다.** 아래 화면은 내장 샘플 API 서버의 데이터입니다. 교육 레슨은 브라우저의 시뮬레이터에서 실행합니다.

## 샘플로 시작하기

Git, Node.js, npm, 웹 브라우저를 준비하세요. 아래 명령은 Node.js 26.14.0과 npm 11에서 검증한 구성입니다. 샘플 모드에는 Kubernetes 클러스터, kubectl, AI 개발 도구가 필요 없습니다.

```bash
git clone https://github.com/hacknyang-back/kubernetes-administration-center.git
cd kubernetes-administration-center
npm ci
npm run build
npm run sample
```

터미널에 출력된 **접속 주소(토큰 포함)** 전체를 같은 컴퓨터의 브라우저에서 여세요. 기본 주소는 `127.0.0.1:8003`입니다. 상단에 **샘플 데이터**가 표시되면 왼쪽 메뉴에서 **클러스터 토폴로지** 또는 **Cube 배움터**를 선택하세요. 8003을 사용 중이면 마지막 명령을 `KAC_PORT=8014 npm run sample`로 바꾸세요. 종료하려면 터미널에서 `Ctrl+C`를 누르세요.

## 클러스터 토폴로지

![샘플 db-0에서 web Service까지의 경로와 각 단계의 판정 근거](docs/verification/light-topology-trace-db-0.png)

샘플은 컨트롤 플레인 1대와 워커 3대로 구성됩니다. **트래픽 따라가기**에서 출발 Pod로 `db-0`, 목적지 Service로 `web`을 선택해 보세요. 노드 위의 연결선과 오른쪽 단계 설명을 함께 보면 DNS 조회, Service 주소 변환, 엔드포인트 선택이 어떻게 이어지는지 알 수 있습니다. 경로와 허용 여부는 리소스 명세에서 예측하며, 실제 패킷 전달은 클러스터의 CNI 및 데이터 경로에 따라 달라집니다.

## Cube 배움터

![컨트롤 루프와 스케줄링 트랙이 보이는 Cube 배움터](docs/verification/light-learn-hub.png)

**12개 레슨 · 6개 트랙 · 확인 문제 24개.** Pod를 삭제하거나 노드에 taint를 걸면 컨트롤러와 스케줄러가 다음 단계에서 어떻게 반응하는지 볼 수 있습니다. 각 과제는 시뮬레이터의 상태로 완료를 판정하고, 진행 상황은 같은 브라우저에서 이어 할 수 있도록 저장합니다.

| 트랙 | 레슨 |
| --- | --- |
| 컨트롤 루프 | Pod 자가 치유 · 롤링 업데이트와 롤백 |
| 스케줄링 | 스케줄러의 노드 선택 · Taint, Toleration과 nodeSelector |
| 네트워크 | Service와 EndpointSlice · NetworkPolicy 허용과 차단 |
| 스토리지 | PV, PVC, StorageClass와 데이터 지속성 |
| 보안 | 사용자와 ServiceAccount의 RBAC 권한 |
| 운영 | 노드 장애와 복구 · cordon과 drain · PodDisruptionBudget · HPA 자동 확장 |

### 세 가지 실험실

| NetworkPolicy | RBAC | Storage |
| --- | --- | --- |
| [![NetworkPolicy 실험실 연결 그래프](docs/verification/light-learn-netpol.png)](docs/verification/light-learn-netpol.png) | [![RBAC 실험실의 권한 판정](docs/verification/light-learn-rbac.png)](docs/verification/light-learn-rbac.png) | [![Storage 실험실의 볼륨 바인딩](docs/verification/light-learn-storage.png)](docs/verification/light-learn-storage.png) |
| 기본 차단 정책을 적용한 뒤 DNS와 앱 통신을 차례로 허용해 보세요. YAML 한 줄이 어떤 연결을 바꿨는지 그래프와 판정 이유에서 확인합니다. | Role과 RoleBinding을 적용하고 같은 계정으로 Pod 목록 조회와 로그 읽기를 비교합니다. 직접 입력한 요청도 규칙 및 대응하는 `kubectl auth can-i` 명령과 함께 확인합니다. | PVC와 Pod를 만들고 볼륨이 바인딩되는 시점을 관찰합니다. 회수 정책을 Delete와 Retain으로 바꿔 PVC 삭제 후 PV와 데이터의 수명을 비교합니다. |

## 기존 클러스터에 연결하기

빌드 후 관리용 컴퓨터에서 아래 경로를 자신의 kubeconfig 경로로 바꿔 실행하세요. KAC는 시작할 때 읽기 전용 모드이며, 기본적으로 루프백 주소에서만 접속을 받습니다. 콘솔의 접속 주소에 포함된 토큰은 비공개로 보관하세요.

```bash
KAC_KUBECONFIG="$HOME/.kube/kac-config" npm start
```

## 검증 범위

4차 개발 기록 기준으로 단위·API 테스트 **90개**가 통과했고, 샘플 모드 브라우저 검사 **67개**가 **3회 연속** 통과했습니다. 실제 API Server의 인증·인가, CNI의 정책 집행, CSI의 볼륨 처리, Pod exec 및 port-forward는 실클러스터 검증이 남아 있습니다. [기능별 검증 기록](docs/VERIFICATION.md)

Kubernetes는 The Linux Foundation의 상표입니다.
