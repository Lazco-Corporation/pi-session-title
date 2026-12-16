import assert from "node:assert/strict";
import { test } from "node:test";
import { fillTemplate } from "../src/template.ts";

test("a known name is replaced", () => {
  assert.equal(fillTemplate("{{a}} and {{b}}", { a: "one", b: "two" }), "one and two");
});

test("the same name can appear twice", () => {
  assert.equal(fillTemplate("{{a}}/{{a}}", { a: "x" }), "x/x");
});

test("an unknown name is left in place", () => {
  assert.equal(fillTemplate("{{a}} {{nope}}", { a: "one" }), "one {{nope}}");
});

test("an empty value is allowed and leaves nothing behind", () => {
  assert.equal(fillTemplate("[{{a}}]", { a: "" }), "[]");
});

test("text with no names is returned unchanged", () => {
  assert.equal(fillTemplate("plain text", { a: "one" }), "plain text");
});

test("a lone or malformed brace is not touched", () => {
  assert.equal(fillTemplate("{a} {{ a }} {{-}}", { a: "one" }), "{a} {{ a }} {{-}}");
});

test("a value that looks like a placeholder is not expanded again", () => {
  assert.equal(fillTemplate("{{a}}", { a: "{{b}}", b: "deep" }), "{{b}}");
});
