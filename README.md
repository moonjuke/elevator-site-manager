# 내 현장 점검 달력

승강기 유지관리 현장의 자체점검 기록을 **월별 달력**, **일자별 목록**, **이번 달 남은 현장**으로 보는 모바일 웹앱(PWA)입니다.
데이터는 공공데이터포털의 한국승강기안전공단 API에서 가져옵니다.

## 쓰는 데이터
| API | 용도 |
|---|---|
| 승강기정보및검사이력 `ElevatorInformationService/getElevatorViewM` | 건물명, 호기, 주소, 기종, 보수업체, 운행 유효기간 |
| 승강기자체점검결과정보 `ElevatorSelfCheckService/getSelfCheckList` | 점검년월(YYYYMM) + 승강기고유번호 → 점검일자, 결과, 점검자 |

두 API 모두 공공데이터포털에서 활용신청한 같은 인증키로 호출됩니다.

## 월간 보고서
오른쪽 위 **보고서** 버튼. 고른 달·팀(전체 또는 팀별)의 점검률, 점검 완료·미점검 수와 미점검 현장 목록(건물별 호기), 보완 필요 현장(조건부합격 기한·불합격), 검사 유효기간 만료 60일 이내(검사 접수 여부), 안전관리자 교육 만료 60일 이내를 한 장에 보여 줍니다. 전체로 보면 팀별 현황 표가 붙습니다.
- **인쇄 · PDF 저장**: 보고서만 A4 한 장 모양으로 인쇄합니다. 인쇄 화면에서 대상(프린터)을 'PDF로 저장'으로 고르면 PDF 파일이 됩니다.
- **글로 공유**: 카톡·메일에 붙일 요약 글. 폰은 공유 창, PC는 복사.
- 새로 조회하지 않고 앱이 불러온 기록만 씁니다. 점검률·미점검은 고른 달 기록, 보완·만료·교육은 작성일 기준 현재 상태입니다.

## 구성
- `index.html` — 앱 전체(화면, 샘플 데이터, API 연동). 설정 화면에서 승강기고유번호와 인증키 또는 중계 서버 주소를 넣습니다. 설정은 그 기기의 브라우저에만 저장됩니다.
- `manifest.webmanifest`, `sw.js`, `icon.svg` — 휴대폰 홈 화면에 앱처럼 추가하기 위한 파일
- `team.js`, `firebase-config.js`, `firestore.rules` — 팀 로그인(선택)
- `qr.js`, `vendor/jsQR.min.js` — QR·번호로 현장 찾기. 머리글의 QR 버튼으로 승강기 안 QR 스티커(국가승강기정보센터 `m.elevator.go.kr/qrcode.do?no_plaq=승강기번호`)를 찍거나 번호를 넣으면, 팀 현장이면 그 카드를 열고 아니면 공개 정보를 보여 주고 팀에 등록할 수 있게 합니다. 앱 주소에 `?no=번호`를 붙이면 그 번호를, `?scan=1`이면 카메라를 바로 엽니다. jsQR(Apache 2.0)은 BarcodeDetector가 없는 브라우저(아이폰 등)에서만 불러옵니다.
- `worker/` — Cloudflare Worker 중계 서버. 인증키를 서버에 보관하고, 브라우저 CORS 제한을 피합니다.

## 팀 로그인 (구글 로그인, Firebase)
`firebase-config.js`가 `null`이면 로그인 없이 기기별로 저장합니다. Firebase 웹앱 설정값을 넣으면:
- 구글 계정으로 로그인, **처음 로그인한 사람이 관리자**
- 다른 사람은 로그인하면 승인 대기 → 관리자가 설정 화면의 "팀원 관리"에서 승인
- 관리자가 저장한 인증키·현장 목록을 팀원이 함께 씀 (Firestore `settings/app`)
- 직접 완료 표시는 누가 했는지 함께 기록되고 팀원 모두에게 보임 (Firestore `manual`)
- 현장 메모(출입 비밀번호·관리소장 연락처·주차·제어반·특이사항)는 승인된 팀원끼리 함께 보고 고침 (Firestore `memos/all`). 누가 언제 고쳤는지와 바로 전 내용을 남기고, 기기에도 사본을 두어 인터넷이 안 될 때도 보임. 로그아웃하거나 내보낸 팀원 기기에서는 사본을 지움

Firebase 콘솔에서 할 일: Authentication에서 Google 로그인 사용, 승인된 도메인에 `moonjuke.github.io` 추가, Firestore 생성 후 `firestore.rules` 내용을 규칙 탭에 게시.

## 중계 서버 올리기 (Cloudflare Workers, 무료)
```sh
cd worker
npx wrangler login
npx wrangler secret put SERVICE_KEY   # 공공데이터포털 일반 인증키(Decoding) 붙여넣기
npx wrangler deploy                    # 출력되는 https://elevator-proxy.<계정>.workers.dev 주소를 앱 설정의 '중계 서버 주소'에 입력
```

## 앱 올리기 (GitHub Pages)
저장소 Settings → Pages → Branch `main` / `/ (root)` 선택 → 저장.
잠시 뒤 `https://<계정>.github.io/elevator-site-manager/` 에서 열립니다.

