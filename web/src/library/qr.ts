// Only explicitly selected fields cross the product boundary.
export function forgeURL(base: string, short: string, title?: string) {
  const query = new URLSearchParams({ url: short, from: "linkup" });
  if (title?.trim()) query.set("title", Array.from(title.trim()).slice(0, 100).join(""));
  return base.replace(/\/+$/, "") + "/new?" + query;
}
