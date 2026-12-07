<div align="center">

![HackNyang KAC와 로봇 고양이 Cube](docs/images/kac.svg)

# HackNyang KAC · 쿠버네티스 관리센터

**“이 Service로 보낸 요청은 어느 Pod에 도착할까?”**<br>
노드 배치, Service 엔드포인트, NetworkPolicy 판정을 한 화면에 연결하고,<br>
궁금한 점은 로봇 고양이 **Cube**와 함께 **배움터**에서 직접 바꿔 보며 익히는 쿠버네티스 학습·관리 도구입니다.

![mode](https://img.shields.io/badge/mode-샘플%20데이터-7B45E6)
![lessons](https://img.shields.io/badge/레슨-12개%20·%206개%20트랙-6B35D6)
![labs](https://img.shields.io/badge/실험실-NetworkPolicy%20·%20RBAC%20·%20Storage-6B35D6)
![node](https://img.shields.io/badge/Node.js-%E2%89%A522.18-5FA04E)
![cluster](https://img.shields.io/badge/실클러스터%20검증-예정-lightgrey)

[빠르게 시작하기](#-빠르게-시작하기) · [클러스터 토폴로지](#-클러스터-토폴로지와-트래픽-따라가기) · [Cube 배움터](#-cube-배움터) · [실험실](#-세-가지-실험실) · [관리 화면](#-샘플-데이터로-보는-관리-화면) · [검증 범위](#-검증-범위)

</div>

> [!IMPORTANT]
> **이 README의 모든 화면은 샘플 모드입니다.** KAC에 내장된 가짜 API 서버(Control Plane 1 + Worker 3)의 예시 데이터이며, 앱 상단에도 **샘플 데이터** 띠가 항상 표시됩니다. 교육 레슨은 브라우저 안의 시뮬레이터에서 동작합니다. **실제 Kubernetes 클러스터에서의 검증은 아직 별도로 남아 있습니다.**

---

## ✨ 한눈에 보기

| | 무엇을 할 수 있나요? |
| --- | --- |
| 🗺️ **클러스터 토폴로지** | 노드·Pod·Service를 실제 배치대로 그리고, **트래픽 따라가기**로 요청 경로를 단계별로 보여 줍니다. |
| 🐱 **Cube 배움터** | **12개 레슨 · 6개 트랙 · 확인 문제 24개.** 브라우저 시뮬레이터에서 Pod를 지우고, 노드를 고장 내며 컨트롤러의 반응을 관찰합니다. |
| 🧪 **세 가지 실험실** | NetworkPolicy · RBAC · Storage 객체를 직접 적용하고, 판정 이유를 그래프와 표로 확인합니다. |
| 🩺 **관리 화면** | 클러스터 개요, 진단 센터, 네트워크 3계층, 리소스 상세, 권한 조회까지 — 샘플 데이터로 바로 둘러볼 수 있습니다. |

---

## 🚀 빠르게 시작하기

> 샘플 모드에는 **Kubernetes 클러스터, kubectl, AI 도구가 필요 없습니다.** Git, Node.js, 웹 브라우저만 있으면 됩니다.

**1. 준비물** — Git, Node.js **22.18 이상**과 npm (Node.js 26.14.0 · npm 11에서도 확인)

**2. 설치하고 실행하기**

```bash
git clone https://github.com/hacknyang-back/kubernetes-administration-center.git
cd kubernetes-administration-center
npm ci          # 의존성 설치
npm run build   # 웹 화면 빌드
npm run sample  # 샘플 모드 실행
```

**3. 브라우저로 열기** — 터미널에 출력된 **접속 주소(토큰 포함) 전체**를 같은 컴퓨터의 브라우저에 붙여 넣으세요. 기본 포트는 `8003`입니다.

**4. 둘러보기** — 상단에 **샘플 데이터** 띠가 보이면 성공! 왼쪽 메뉴의 **Cube 배움터** 또는 **클러스터 토폴로지**부터 시작해 보세요.

<details>
<summary>💡 자주 막히는 곳</summary>

- **8003 포트를 이미 사용 중이에요** → `KAC_PORT=8014 npm run sample`처럼 다른 포트로 실행하세요.
- **"접속 토큰이 필요합니다"가 떠요** → 주소창에 `127.0.0.1:8003`만 입력하면 안 됩니다. 터미널에 나온 토큰 포함 주소 전체를 여세요.
- **종료하려면?** → 터미널에서 `Ctrl+C`를 누르세요.

</details>

---

## 🗺️ 클러스터 토폴로지와 트래픽 따라가기

![샘플 db-0에서 web Service까지의 경로와 각 단계의 판정 근거](docs/screenshots/topology-trace.png)

샘플 클러스터는 컨트롤 플레인 1대와 워커 3대입니다. 오른쪽 **트래픽 따라가기**에서 출발 Pod `db-0`, 대상 Service `web`을 고르고 **따라가기**를 눌러 보세요.

1. **DNS 질의** — `web` → `web.kac-demo.svc.cluster.local`을 CoreDNS에 묻습니다.
2. **ClusterIP 응답** — 어떤 NIC에도 없는 가상 IP를 받습니다.
3. **Service 규칙(DNAT)** — kube-proxy 규칙이 Ready 엔드포인트 중 하나로 목적지를 바꿉니다.
4. **전달** — 같은 노드면 veth/브리지로, 다른 노드면 CNI를 거쳐 Pod에 닿습니다.

각 단계에는 **관찰**(API에서 읽은 값) · **파생**(KAC가 계산한 값) · **개념**(설명용 도식) 표시가 붙어 있어, 무엇이 실제 데이터이고 무엇이 예측인지 구분할 수 있습니다.

> 경로와 허용 여부는 리소스 명세로 **예측**한 결과입니다. 실제 패킷 전달은 클러스터의 CNI와 데이터 경로에 따라 달라질 수 있습니다.

---

## 🐱 Cube 배움터

![Cube 마스코트와 트랙별 레슨 카드가 보이는 Cube 배움터](docs/screenshots/learn-hub.png)

**12개 레슨 · 6개 트랙 · 확인 문제 24개.** 각 과제는 시뮬레이터 상태로 완료를 판정하고, 진행 상황은 같은 브라우저에 저장되어 다음에 이어 할 수 있습니다.

| 트랙 | 레슨 |
| --- | --- |
| 🔁 컨트롤 루프 | Pod 자가 치유 · 롤링 업데이트와 롤백 |
| 📍 스케줄링 | 스케줄러의 노드 선택 · Taint, Toleration과 nodeSelector |
| 🌐 네트워크 | Service와 EndpointSlice · NetworkPolicy 허용과 차단 |
| 💾 스토리지 | PV, PVC, StorageClass와 데이터 지속성 |
| 🔐 보안 | 사용자와 ServiceAccount의 RBAC 권한 |
| 🛠️ 운영 | 노드 장애와 복구 · cordon과 drain · PodDisruptionBudget · HPA 자동 확장 |

<table>
<tr>
<td width="50%"><img src="docs/screenshots/lesson-rolling-update.png" alt="롤링 업데이트 레슨을 한 단계씩 진행하는 화면"></td>
<td width="50%"><img src="docs/screenshots/sandbox-node-failure.png" alt="자유 실습 샌드박스에서 worker-1 장애 후 NotReady와 taint가 붙은 화면"></td>
</tr>
<tr>
<td><b>롤링 업데이트와 롤백</b><br>재생·한 단계 버튼으로 ReplicaSet이 교체되는 순간을 멈춰 보며 관찰합니다.</td>
<td><b>자유 실습 샌드박스</b><br>노드에 <b>장애 발생</b>을 누르면 NotReady → taint → Pod 재배치까지 이어지는 흐름을 볼 수 있습니다.</td>
</tr>
</table>

---

## 🧪 세 가지 실험실

실험실은 실제 쿠버네티스 객체 형식(YAML)을 KAC의 평가 코드로 판정합니다. **클러스터에는 아무것도 적용되지 않습니다.**

| NetworkPolicy | RBAC | Storage |
| --- | --- | --- |
| [![NetworkPolicy 실험실 연결 그래프](docs/screenshots/lab-netpol.png)](docs/screenshots/lab-netpol.png) | [![RBAC 실험실의 권한 판정](docs/screenshots/lab-rbac.png)](docs/screenshots/lab-rbac.png) | [![Storage 실험실의 볼륨 바인딩](docs/screenshots/lab-storage.png)](docs/screenshots/lab-storage.png) |
| 기본 차단 정책을 적용한 뒤 DNS와 앱 통신을 차례로 허용합니다. YAML 한 줄이 어떤 연결을 바꿨는지 그래프와 판정 이유로 확인합니다. | Role과 RoleBinding을 붙이며 같은 계정의 요청이 허용·거부되는 이유를 비교합니다. `kubectl auth can-i` 형태로 직접 물어볼 수도 있습니다. | PVC와 Pod를 만들고 볼륨이 바인딩되는 시점을 관찰합니다. 회수 정책 Delete와 Retain에 따라 데이터 수명이 어떻게 달라지는지 비교합니다. |

---

## 🩺 샘플 데이터로 보는 관리 화면

배움터에서 익힌 개념을 실제 관리 화면에서 다시 확인할 수 있습니다. 아래 화면도 모두 **샘플 데이터**입니다.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/overview.png" alt="클러스터 개요와 준비 상태 점검"></td>
<td width="50%"><img src="docs/screenshots/diagnose.png" alt="진단 센터의 확정 원인 카드"></td>
</tr>
<tr>
<td><b>클러스터 개요</b> — 버전, 노드, CNI, Control Plane 상태를 읽기 전용으로 점검합니다.</td>
<td><b>진단 센터</b> — 롤아웃 정체, PVC Pending 같은 문제의 확정 원인과 근거, 다음에 실행할 kubectl 명령을 정리합니다.</td>
</tr>
<tr>
<td><img src="docs/screenshots/network.png" alt="네트워크 3계층에서 web Service의 엔드포인트 Pod가 강조된 화면"></td>
<td><img src="docs/screenshots/deployment-detail.png" alt="Deployment web 상세와 롤아웃 이력"></td>
</tr>
<tr>
<td><b>네트워크 3계층</b> — Node·Pod·Service 네트워크를 나눠 보여 주고, Service를 고르면 엔드포인트 Pod가 강조됩니다.</td>
<td><b>리소스 상세</b> — Deployment의 롤아웃 이력, ReplicaSet, 이벤트를 한 화면에서 봅니다.</td>
</tr>
<tr>
<td><img src="docs/screenshots/graph.png" alt="관계도 탐색에서 Service web을 시작점으로 Ingress, EndpointSlice, Pod가 연결된 화면"></td>
<td><img src="docs/screenshots/access.png" alt="권한 조회 화면의 RBAC 관계도"></td>
</tr>
<tr>
<td><b>관계도 탐색</b> — ownerReferences·selector 등 실제 API 필드로 리소스 사이의 연결을 따라갑니다.</td>
<td><b>권한 조회</b> — 주체 → 바인딩 → 역할로 이어지는 RBAC 관계도를 그립니다.</td>
</tr>
</table>

---

## 🔌 기존 클러스터에 연결하기 (실험적)

> [!WARNING]
> 실클러스터 연결은 아직 검증되지 않았습니다. 학습용이라면 샘플 모드를 먼저 사용하세요.

빌드 후 관리용 컴퓨터에서 kubeconfig 경로를 지정해 실행합니다. KAC는 **읽기 전용 모드**로 시작하며, 기본적으로 루프백 주소(`127.0.0.1`)에서만 접속을 받습니다. 접속 주소의 토큰은 다른 사람과 공유하지 마세요.

```bash
KAC_KUBECONFIG="$HOME/.kube/kac-config" npm start
```

---

## ✅ 검증 범위

| 구분 | 상태 |
| --- | --- |
| 단위·API 테스트 | ✅ **90개** 통과 (4차 개발 기록 기준) |
| 샘플 모드 브라우저 검사 | ✅ **67개**, **3회 연속** 통과 |
| 실제 API Server의 인증·인가 | ⏳ 실클러스터 검증 예정 |
| CNI의 NetworkPolicy 집행 | ⏳ 실클러스터 검증 예정 |
| CSI의 볼륨 처리 | ⏳ 실클러스터 검증 예정 |
| Pod exec · port-forward | ⏳ 실클러스터 검증 예정 |

자세한 내용은 [기능별 검증 기록](docs/VERIFICATION.md)과 [설계 결정 기록(ADR)](docs/adr/)을 참고하세요.

---

<div align="center">

<sub>스크린샷은 <code>npm run sample</code> 실행 화면(라이트 테마, 1440×900)을 촬영했습니다 · <a href="docs/screenshots/">docs/screenshots/</a></sub><br>
<sub>Kubernetes는 The Linux Foundation의 상표입니다.</sub>

</div>
