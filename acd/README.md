# ACD TOOL

오티스 ACD(ACD3/4/5, GECB) 제어반의 정품 서비스툴(SVT) 대신 갤럭시 폰 크롬에서 쓰는 화면과 키패드.

- 2줄 LCD + SVT 키 (MODULE, FUNCTION, SET, SHIFT, 0~9, ., GO ON, GO BACK, CLEAR, ENTER)
- 처음에는 **체험 화면**: 가짜 보드(`js/demo.js`)가 키에 답함. 실제 GECB 메뉴가 아님
- **케이블 연결**: FTDI 케이블(WebUSB)로 키 바이트를 보내고 받은 바이트를 화면에 그림. 포트는 `../acd-log/js/serial.js`의 `AcdPort` 재사용, 기본 9600 8O1(추정)
- 아래 칸에 주고받은 바이트가 16진수로 보임

## 아직 모르는 것 (현장 기록 후 고칠 곳)

| 무엇 | 지금 | 고칠 곳 |
|---|---|---|
| 키마다 보낼 바이트 | ASCII 추정 (MODULE 4D, ENTER 0D …) | `js/keys.js`의 `DEFAULT_BYTES` (폰 설정 화면에서도 바꿔 저장 가능) |
| 보드 화면 형식 | 글자 + CR/LF + ESC [ 제어(VT100류) 추정 | `js/screen.js`의 `Screen.feed()` |
| 통신 속도·형식 | 9600 8O1 | 설정 화면, 또는 `acd-log/js/serial.js` `DEFAULT_LINE` |
| 화면 칸 수 | 16칸 × 2줄 | 설정 화면 |

## 시험

```
node --test acd/test/*.test.mjs
```
