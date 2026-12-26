/** 轻量解析 Markdown 可选 YAML Frontmatter，不依赖编辑器包 */
export function parseFrontmatterMarkdown(raw: string): {
  title?: string;
  description?: string;
  body: string;
} {
  const normalized = String(raw ?? '').replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) {
    return { body: normalized };
  }
  const fm = match[1];
  const body = match[2];
  const getField = (key: string): string | undefined => {
    const m = fm.match(new RegExp(`^${key}\\s*:\\s*(.+)$`, 'm'));
    if (!m) return undefined;
    return m[1].trim().replace(/^['"]|['"]$/g, '');
  };
  return {
    title: getField('title'),
    description: getField('description'),
    body: body.trimStart(),
  };
}
