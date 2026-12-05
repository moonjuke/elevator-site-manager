// 구글 앱스 스크립트(script.google.com)에 붙여 넣는 코드.
// GitHub 예약 실행이 몇 시간씩 늦거나 아예 안 생길 때, 구글이 30분마다 이 함수를 불러 두 작업을 깨운다.
//   - 정보센터 검사일정 조회(elv-schedule.yml): 30분마다 깨움 → 할 일이 있을 때만 로그인(스크립트가 판단)
//   - 점검 기록 미리 조회(prefetch.yml): 한국 시각 4시, 8~20시 짝수 시, 매달 1일 0시 → 그 시각 앞 30분 안에 한 번
// 필요한 것: 프로젝트 설정 > 스크립트 속성에 GITHUB_TOKEN (이 저장소만, Actions 읽기·쓰기 권한의 fine-grained 토큰)
// 트리거: 함수 wake, 시간 기반, 30분마다

const REPO = "moonjuke/elevator-site-manager";
const PREFETCH_H = [4, 8, 10, 12, 14, 16, 18, 20];

function wake() {
  const props = PropertiesService.getScriptProperties();
  const token = props.getProperty("GITHUB_TOKEN");
  if (!token) throw new Error("스크립트 속성에 GITHUB_TOKEN 이 없습니다");
  const kst = new Date(Date.now() + 9 * 3600e3);
  const h = kst.getUTCHours(), m = kst.getUTCMinutes(), d = kst.getUTCDate();

  dispatch_(token, "elv-schedule.yml");

  const slot = m < 30 && (PREFETCH_H.indexOf(h) >= 0 || (d === 1 && h === 0));
  const last = Number(props.getProperty("prefetchAt") || 0);
  if (slot && Date.now() - last > 90 * 60e3) {
    dispatch_(token, "prefetch.yml");
    props.setProperty("prefetchAt", String(Date.now()));
  }
}

function dispatch_(token, file) {
  const res = UrlFetchApp.fetch("https://api.github.com/repos/" + REPO + "/actions/workflows/" + file + "/dispatches", {
    method: "post",
    contentType: "application/json",
    muteHttpExceptions: true,
    headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
    payload: JSON.stringify({ ref: "main", inputs: { auto: true } }),
  });
  if (res.getResponseCode() !== 204) throw new Error(file + " 깨우기 실패 " + res.getResponseCode() + ": " + res.getContentText().slice(0, 200));
}

// 처음 한 번 손으로 실행해 보는 용도: 두 작업을 바로 깨워 본다(미리 조회는 90분 안에 돈 적 있으면 작업 안에서 건너뜀)
function testOnce() {
  const token = PropertiesService.getScriptProperties().getProperty("GITHUB_TOKEN");
  dispatch_(token, "elv-schedule.yml");
  dispatch_(token, "prefetch.yml");
}
