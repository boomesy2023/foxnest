import { describe, expect, it } from "vitest";
import {
  buildReduceInput,
  MAP_REDUCE_THRESHOLD,
  mapSystemPrompt,
  needsMapReduce,
  reduceSystemPrompt,
  SUMMARY_STYLES,
  summarySystemPrompt,
} from "./summaryService";

describe("summary prompts", () => {
  it("covers all three styles with distinct instructions", () => {
    expect(SUMMARY_STYLES).toEqual(["tldr", "bullets", "structured"]);
    const prompts = SUMMARY_STYLES.map((style) => summarySystemPrompt(style));
    expect(new Set(prompts).size).toBe(3);
    for (const prompt of prompts) {
      expect(prompt).toContain("阅读摘要助手");
      expect(prompt).toContain("与原文相同的语言");
    }
  });

  it("requires bullet lines to start with a dash", () => {
    expect(summarySystemPrompt("bullets")).toContain("「- 」开头");
  });

  it("asks structured output for background, view and conclusion", () => {
    const prompt = summarySystemPrompt("structured");
    expect(prompt).toContain("背景");
    expect(prompt).toContain("核心观点");
    expect(prompt).toContain("结论");
  });

  it("map prompt extracts key points without inventing content", () => {
    const prompt = mapSystemPrompt();
    expect(prompt).toContain("关键事实与观点");
    expect(prompt).toContain("保留数字与专有名词");
  });

  it("reduce prompt prevents repetition and fabrication", () => {
    const prompt = reduceSystemPrompt("tldr");
    expect(prompt).toContain("一句话");
    expect(prompt).toContain("不要重复内容");
    expect(prompt).toContain("不要添加片段中没有的信息");
  });
});

describe("buildReduceInput", () => {
  it("labels each partial in order", () => {
    const input = buildReduceInput([" 要点甲 ", "要点乙"]);
    expect(input).toContain("【片段 1】");
    expect(input).toContain("要点甲");
    expect(input).toContain("【片段 2】");
    expect(input).toContain("要点乙");
    expect(input.indexOf("片段 1")).toBeLessThan(input.indexOf("片段 2"));
  });

  it("returns an empty string for no partials", () => {
    expect(buildReduceInput([])).toBe("");
  });
});

describe("needsMapReduce", () => {
  it("uses a single call for short text", () => {
    expect(needsMapReduce("短文章")).toBe(false);
    expect(needsMapReduce("a".repeat(MAP_REDUCE_THRESHOLD))).toBe(false);
  });

  it("uses map-reduce above the threshold", () => {
    expect(needsMapReduce("a".repeat(MAP_REDUCE_THRESHOLD + 1))).toBe(true);
  });

  it("respects a custom threshold and trims whitespace", () => {
    expect(needsMapReduce("  " + "x".repeat(20) + "  ", 20)).toBe(false);
    expect(needsMapReduce("x".repeat(21), 20)).toBe(true);
  });
});
