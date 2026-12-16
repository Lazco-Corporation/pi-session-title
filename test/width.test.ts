import assert from "node:assert/strict";
import { test } from "node:test";
import { displayWidth, truncateToWidth } from "../src/width.ts";

test("a Latin letter, a digit, and a space take one column", () => {
  assert.equal(displayWidth("Fix login 42"), 12);
  assert.equal(displayWidth(""), 0);
});

test("a CJK character takes two columns", () => {
  assert.equal(displayWidth("登入"), 4);
  assert.equal(displayWidth("ログイン"), 8);
  assert.equal(displayWidth("로그인"), 6);
});

/**
 * The case this module exists for: twenty characters that fill forty columns.
 * A character count lets this title run to twice the room it was given.
 */
test("a mixed title is measured in columns, not characters", () => {
  const title = "側聊確認對話框位置修正與主對話框層級處理";
  assert.equal(title.length, 20);
  assert.equal(displayWidth(title), 40);
  assert.equal(displayWidth("LAZ-679 T4 bucket 設定以 DB 為準"), 32);
});

test("full-width punctuation and emoji take two columns", () => {
  assert.equal(displayWidth("修正：登入"), 10);
  assert.equal(displayWidth("🚀"), 2);
});

test("a title inside the limit is returned as it is", () => {
  assert.equal(truncateToWidth("Fix login", 9), "Fix login");
  assert.equal(truncateToWidth("登入修正", 8), "登入修正");
});

test("a cut title ends with the mark and stays inside the limit", () => {
  const cut = truncateToWidth("Fix the login redirect loop", 12);
  assert.equal(cut, "Fix the log…");
  assert.equal(displayWidth(cut), 12);
});

test("a wide character that does not fit is dropped whole", () => {
  // Nine columns leave eight for text. The fifth character would need ten.
  const cut = truncateToWidth("登入頁面重新導向", 9);
  assert.equal(cut, "登入頁面…");
  assert.ok(displayWidth(cut) <= 9);
});

test("a cut does not leave a space before the mark", () => {
  assert.equal(truncateToWidth("Fix login redirect", 5), "Fix…");
});
