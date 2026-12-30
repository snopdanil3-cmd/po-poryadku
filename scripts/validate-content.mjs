import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const errors = [];
let jsonCount = 0;

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await walk(full));
    else if (entry.isFile() && entry.name.endsWith(".json")) out.push(full);
  }
  return out;
}

for (const file of await walk(path.join(root, "content"))) {
  try {
    JSON.parse(await readFile(file, "utf8"));
    jsonCount++;
  } catch (error) {
    errors.push(`Invalid JSON: ${path.relative(root, file)} — ${error.message}`);
  }
}

async function checkExam(subject, expected) {
  const base = path.join(root, "content", subject);
  const index = JSON.parse(await readFile(path.join(base, "index.json"), "utf8"));
  const exam = index.exam;
  if (!exam) {
    errors.push(`${subject}: exam metadata is missing`);
    return;
  }
  if (exam.p1 !== expected.part1 || exam.n !== expected.tasks) {
    errors.push(`${subject}: expected ${expected.part1}/${expected.tasks} tasks, got ${exam.p1}/${exam.n}`);
  }
  const part2 = Object.values(index.egePoints || {}).reduce((sum, value) => sum + value, 0);
  if (exam.p1 + part2 !== expected.points) {
    errors.push(`${subject}: primary point total should be ${expected.points}, got ${exam.p1 + part2}`);
  }
  if (index.mockMax !== expected.part1) {
    errors.push(`${subject}: mockMax should be ${expected.part1}, got ${index.mockMax}`);
  }
  if (subject === "oge" && [15, 16, 17, 18, 19, 23, 24, 25].some(n => !(exam.geo || []).includes(n))) {
    errors.push("oge: geometry score mapping must include tasks 15–19 and 23–25");
  }
  for (const [blockId, lessonMap] of Object.entries(index.egeMap || {})) {
    for (const [lessonId, taskNo] of Object.entries(lessonMap)) {
      if (typeof taskNo === "number" && (taskNo < 1 || taskNo > expected.tasks)) {
        errors.push(`${subject}: invalid task number ${taskNo} in map ${blockId}/${lessonId}`);
      }
    }
  }
  const topicCount = Object.keys(index.egeTopics || {}).length;
  if (topicCount !== expected.tasks) {
    errors.push(`${subject}: expected ${expected.tasks} task-topic labels, got ${topicCount}`);
  }
  for (const mockMeta of index.mocks || []) {
    const file = path.join(base, "mocks", mockMeta.file);
    const mock = JSON.parse(await readFile(file, "utf8"));
    if (mockMeta.part === 1) {
      if (mock.max !== expected.part1 || mock.tasks.length !== expected.part1) {
        errors.push(`${subject}/${mockMeta.file}: part-one mock should contain ${expected.part1} tasks`);
      }
      const nums = mock.tasks.map(task => task.ege);
      const wanted = Array.from({ length: expected.part1 }, (_, i) => i + 1);
      if (nums.some((n, i) => n !== wanted[i])) {
        errors.push(`${subject}/${mockMeta.file}: task numbers must be ordered 1–${expected.part1}`);
      }
      for (const task of mock.tasks) {
        if (task.a === undefined || !Array.isArray(task.sol) || task.sol.length === 0) {
          errors.push(`${subject}/${mockMeta.file}: ${task.id} needs an answer and worked solution`);
        }
      }
    }
  }
  for (const block of index.blocks || []) {
    for (const lesson of block.lessonList || []) {
      if (Array.isArray(lesson.ege) && lesson.ege.some(n => n < 1 || n > expected.tasks)) {
        errors.push(`${subject}: lesson ${block.id}/${lesson.id} has an invalid task number`);
      }
    }
  }
}

await checkExam("math", { part1: 12, tasks: 19, points: 32 });
await checkExam("oge", { part1: 19, tasks: 25, points: 31 });

const ogeIndex = JSON.parse(await readFile(path.join(root, "content", "oge", "index.json"), "utf8"));
const part2Expected = [20, 21, 22, 23, 24, 25];
const part2Found = new Set();
for (const block of ogeIndex.blocks || []) {
  for (const lesson of block.lessonList || []) {
    const file = path.join(root, "content", "oge", block.id, lesson.id + ".json");
    try {
      const data = JSON.parse(await readFile(file, "utf8"));
      for (const task of data.tasks || []) {
        if (part2Expected.includes(task.ege)) {
          part2Found.add(task.ege);
          if ((!task.manual && task.a === undefined) || !Array.isArray(task.sol) || task.sol.length === 0) {
            errors.push(`oge: task ${task.id} needs an answer or manual-review flag and worked solution`);
          }
        }
      }
      if (lesson.ege && lesson.ege.includes(24) && (!data.examples || data.examples.length === 0)) {
        errors.push("oge: task 24 needs a worked proof example");
      }
    } catch (error) {
      errors.push(`oge: cannot read lesson ${block.id}/${lesson.id}.json — ${error.message}`);
    }
  }
}
for (const n of part2Expected) {
  if (!part2Found.has(n)) errors.push(`oge: no automatically checked practice task found for task ${n}`);
}

const app = await readFile(path.join(root, "js", "app.js"), "utf8");
if (!app.includes("if (l.ege instanceof Array) return;")) {
  errors.push("js/app.js: lessonEges must preserve OGE multi-task lesson mappings");
}
if (!app.includes("if (isOge() && t.ege) return t.ege;")) {
  errors.push("js/app.js: OGE task trainer must preserve task numbers stored on task records");
}
if (/p1: 13, n: 20|20 заданий, 3 ч 55 мин|№14–20|13 \+ 20 = 33/.test(app)) {
  errors.push("js/app.js: obsolete draft EGE-2027 structure remains");
}

console.log(`Validated ${jsonCount} JSON files.`);
if (errors.length) {
  console.error(errors.map((e, i) => `${i + 1}. ${e}`).join("\n"));
  process.exitCode = 1;
} else {
  console.log("Exam structure, mock tests, task labels and key app invariants passed.");
}
