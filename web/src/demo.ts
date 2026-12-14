const TRACKERS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "utm_id",
  "utm_source_platform",
  "utm_creative_format",
  "utm_marketing_tactic",
  "utm_reader",
  "utm_name",
  "utm_cid",
  "utm_viz_id",
  "utm_pubreferrer",
  "utm_swu",
  "gclid",
  "gclsrc",
  "dclid",
  "gad_source",
  "gbraid",
  "wbraid",
  "_ga",
  "_gl",
  "fbclid",
  "fbadid",
  "fb_action_ids",
  "fb_action_types",
  "fb_source",
  "fb_ref",
  "action_object_map",
  "igshid",
  "msclkid",
  "twclid",
  "ttclid",
  "li_fat_id",
  "epik",
  "yclid",
  "ym_debug",
  "_openstat",
  "mc_cid",
  "mc_eid",
  "_hsenc",
  "_hsmi",
  "hsa_cam",
  "hsa_grp",
  "hsa_mt",
  "hsa_src",
  "hsa_ad",
  "hsa_acc",
  "hsa_net",
  "hsa_kw",
  "hsa_tgt",
  "hsa_ol",
  "mkt_tok",
  "vero_id",
  "vero_conv",
  "_kx",
  "wickedid",
  "si",
  "feature",
]);
const TRACKER_PREFIXES = ["utm_", "hsa_", "ref_", "pf_rd_", "pd_rd_"];
// This example is intentionally local. The signed-in composer uses Go.
export function demo(raw: string) {
  try {
    const u = new URL(raw.includes("://") ? raw : "https://" + raw);
    if (!/^https?:$/.test(u.protocol)) return;
    const removed = [...new Set(u.searchParams.keys())].filter((k) => {
      const key = k.toLowerCase();
      return (
        TRACKERS.has(key) || TRACKER_PREFIXES.some((p) => key.startsWith(p))
      );
    });
    removed.forEach((k) => u.searchParams.delete(k));
    u.searchParams.sort();
    return { clean_url: u.href, stripped_params: removed.sort() };
  } catch {
    return;
  }
}
