// 도움말 줄을 키 버튼으로 나누기 (예시 글은 지어낸 것)
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHelp, decodeHelp, readHelp, HELP_KEY, TEAM_HELP_KEY } from "../js/help.js";

const SAMPLE = [
  "\uFEFF모두 보기 : #abc",
  "",
  "시험",
  "",
  "값 보기 : Q  W",
  "",
  "고장 보기 : E",
  " ",
  "1. #abc",
  " 2. Q W 을 눌러 값 확인",
  " 3. K12 을 입력하여 확인",
  "",
  "K1 : 첫째 값",
  "K8 : 고르기 (ABC)",
  "회사 Link",
  "https://example.com",
  "https://example.org/a",
].join("\r\n");

test("이름 : 키 → 이름 + 키 버튼 (띄어쓰기마다 하나)", () => {
  const it = parseHelp(SAMPLE);
  assert.deepEqual(it[0], { type: "cmd", label: "모두 보기", keys: ["#abc"], text: "모두 보기 : #abc" });
  const qw = it.find((x) => x.label === "값 보기");
  assert.deepEqual(qw.keys, ["Q", "W"]);
  assert.deepEqual(it.find((x) => x.label === "고장 보기").keys, ["E"]);
});

test("키 : 설명 → 키 버튼 + 설명", () => {
  const it = parseHelp(SAMPLE);
  const k1 = it.find((x) => x.text === "K1 : 첫째 값");
  assert.equal(k1.type, "key");
  assert.deepEqual(k1.keys, ["K1"]);
  assert.equal(k1.desc, "첫째 값");
  assert.equal(it.find((x) => x.text?.startsWith("K8")).desc, "고르기 (ABC)");
});

test("번호 줄: 한글 앞 영문 덩어리가 키", () => {
  const it = parseHelp(SAMPLE);
  const s = it.filter((x) => x.type === "step");
  assert.deepEqual(s.map((x) => [x.num, x.keys, x.desc]), [
    ["1.", ["#abc"], ""],
    ["2.", ["Q", "W"], "을 눌러 값 확인"],
    ["3.", ["K12"], "을 입력하여 확인"],
  ]);
});

test("글 줄·빈 줄·바로가기", () => {
  const it = parseHelp(SAMPLE);
  assert.deepEqual(it[1], { type: "gap" });
  assert.deepEqual(it[2], { type: "text", text: "시험" });
  assert.deepEqual(it.find((x) => x.type === "link" && x.text === "회사 Link"), { type: "link", text: "회사 Link", url: "https://example.com" });
  assert.deepEqual(it[it.length - 1], { type: "link", text: "https://example.org/a", url: "https://example.org/a" });
  // 겹친 빈 줄은 하나로
  for (let i = 1; i < it.length; i++) assert.ok(!(it[i].type === "gap" && it[i - 1].type === "gap"));
});

test("파일 읽기: UTF-8, 아니면 EUC-KR(메모장)", () => {
  assert.equal(decodeHelp(new TextEncoder().encode("\uFEFF값 : A")), "값 : A");
  const euc = Uint8Array.from([0xb0, 0xaa, 0x20, 0x3a, 0x20, 0x41]); // "값 : A" EUC-KR
  assert.equal(decodeHelp(euc), "값 : A");
});

test("이 폰 도움말이 팀 도움말보다 먼저", () => {
  const m = new Map();
  const st = { getItem: (k) => (m.has(k) ? m.get(k) : null) };
  assert.equal(readHelp(st), null);
  m.set(TEAM_HELP_KEY, JSON.stringify({ text: "팀 : T", src: "팀" }));
  assert.equal(readHelp(st).from, "team");
  m.set(HELP_KEY, JSON.stringify({ text: "폰 : P", src: "폰" }));
  assert.equal(readHelp(st).from, "phone");
  assert.equal(readHelp(st).text, "폰 : P");
  m.set(HELP_KEY, "{망가짐");
  assert.equal(readHelp(st).from, "team");
});
