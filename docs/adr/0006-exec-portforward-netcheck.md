# ADR 0006 — Pod exec · 연결성 검사 · port-forward

- 상태: 채택 (2026-12-06, 4차 개발)

## 배경
1~3차에서는 exec·port-forward·실측 연결성 검사가 미구현이었다. 진단 센터와 "트래픽 따라가기"는 스펙 기준의 **예측**만 보여 줘서, 실제로 통하는지 확인할 방법이 없었다.

## 결정
1. **exec는 한 번 실행하는 명령만** 지원한다(`POST /api/exec`, TTY 없음). 대화형 셸은 브라우저 터미널, 크기 조절, 세션 수명 관리가 필요하고 보안 표면도 크다. 학생과 운영자의 실제 용도(resolv.conf, env, 짧은 확인 명령)는 한 번 실행으로 충분하다.
2. 전송은 `@kubernetes/client-node`의 `Exec`/`PortForward`(WebSocket 채널 프로토콜 v5/v4)를 쓴다. 인증은 kubeconfig를 따르고, 직접 구현하지 않는다.
3. **연결성 검사**(`POST /api/netcheck`)는 출발 Pod 안에서 이미 있는 도구로 TCP 연결을 시도한다(nc → bash `/dev/tcp` → wget → curl). 임시 진단 Pod를 만들지 않으므로 사용자 워크로드나 네임스페이스를 바꾸지 않는다. 결과는 `open / closed / no-tool / exec-failed`이고, 토폴로지에서는 스펙 기준 예측과 나란히 보여 준다.
4. **port-forward**는 KAC 서버가 `127.0.0.1`의 임시 포트에서 열고, TCP 연결마다 WebSocket 스트림을 하나씩 연다(kubectl과 같은 방식). 동시에 최대 10개이며, context를 바꾸면 모두 닫힌다.
5. **안전장치**
   - 모두 관리 모드에서만 동작하고, 감사 기록에 `pod.exec`, `pod.netcheck`, `pod.portforward`를 남긴다.
   - **명령은 기록하지만 출력은 기록하지 않는다.** 출력에 환경 변수 속 비밀 값이 들어 있을 수 있기 때문이다.
   - kube-system의 Pod에서는 Pod 이름을 직접 입력해 확인해야 한다.
   - Running이 아닌 Pod는 409로 거부한다.
   - 출력은 64KB로 자르고, 실행 시간은 15초로 제한한다.
   - 검사 대상 주소는 `[A-Za-z0-9.-:]`로 검증해 셸 주입을 막는다.
6. 가짜 API 서버(`tests/fixtures/fake-kube.ts`)에 WebSocket exec/portforward(v4.channel.k8s.io)를 넣어 통합 테스트와 E2E로 검증한다.

## 결과와 제약
- 가짜 서버는 v4만 협상한다. **실제 API Server와의 v5 채널 협상, 프록시나 로드밸런서를 거치는 WebSocket 업그레이드는 실클러스터 미검증**이다.
- distroless처럼 도구가 없는 이미지에서는 연결성 검사가 `no-tool`이다. 대안은 `kubectl debug` 임시 컨테이너이며 아직 미구현이다(ephemeralcontainers 서브리소스, 쓰기 작업).
- UDP(DNS 53/UDP)는 연결 개념이 없어 이 방식으로 판정하지 않는다.
- port-forward 포트는 KAC가 실행 중인 컴퓨터의 127.0.0.1에만 열린다. 원격 브라우저에서는 열리지 않는다(의도된 제한).
