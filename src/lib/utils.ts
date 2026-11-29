/** Small deterministic helpers shared across features. */

export function makeId(prefix = ""): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}${Date.now().toString(36)}${rand}`;
}

export function stripHtml(html: string): string {
  if (!html) return "";
  const doc = new DOMParser().parseFromString(html, "text/html");
  return (doc.body.textContent ?? "").replace(/\s+/g, " ").trim();
}

export function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export function formatArticleHtml(html: string): string {
  if (!html) return html;
  const holder = document.createElement("div");
  holder.innerHTML = html;
  const bylinePattern = /^\s*[【\[]?(?:文|撰文|作者|记者|编辑|责编|校对|摄影|图片|来源|整理|编译|审核)\s*[｜|：:]/;

  for (const block of Array.from(holder.querySelectorAll("p, div"))) {
    if (block.closest("pre, code") || block.querySelector("p, div")) continue;
    const text = (block.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text.length <= 120 && bylinePattern.test(text)) {
      block.classList.add("article-byline");
      formatTextTree(block, (value) => value
        .replace(/^\s*[【\[]/, "")
        .replace(/[】\]]\s*$/, "")
        .replace(/\s*(?:[｜|：:])\s*/g, " · "));
    }
  }

  formatTextTree(holder, (value) => value
    .replace(/\.{3,}/g, "…")
    .replace(/\s+([，。！？；：、])/g, "$1")
    .replace(/([（【《“‘])\s+/g, "$1")
    .replace(/\s+([）】》”’])/g, "$1"));
  return holder.innerHTML;
}

function formatTextTree(root: ParentNode, format: (value: string) => string): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (!node.parentElement?.closest("pre, code")) nodes.push(node);
  }
  for (const node of nodes) {
    if (node.nodeValue) node.nodeValue = format(node.nodeValue);
  }
}

export function safeJsonArray(raw: string): string[] {
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}
