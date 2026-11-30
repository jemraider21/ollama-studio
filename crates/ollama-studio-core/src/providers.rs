use crate::config::ConfigStore;
use crate::hardware::{
    estimate_memory_fit, estimate_q4_bytes_from_billions, parse_parameter_size_to_billions,
};
use crate::ollama::list_ollama_models;
use crate::types::{
    HardwareInfo, InferenceModel, ModelSearchQuery, ModelSearchResult, ModelVariant,
    ProviderConfig, ProviderTestResult,
};
use anyhow::{anyhow, Result};
use regex::Regex;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, OnceLock};
use std::time::Duration;

const OLLAMA_SITE: &str = "https://ollama.com";
const HF_API_BASE: &str = "https://huggingface.co/api";

fn decode_html_entities(input: &str) -> String {
    let s = input
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&nbsp;", " ");
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn strip_tags(html: &str) -> String {
    static TAG_RE: OnceLock<Regex> = OnceLock::new();
    let re = TAG_RE.get_or_init(|| Regex::new(r"<[^>]+>").unwrap());
    decode_html_entities(&re.replace_all(html, " "))
}

pub fn parse_size_string_to_bytes(raw: &str) -> Option<u64> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"(?i)^(\d+(?:\.\d+)?)\s*(KB|MB|GB|TB|B)$").unwrap());
    let cap = re.captures(raw.trim())?;
    let val = cap.get(1)?.as_str().parse::<f64>().ok()?;
    let unit = cap.get(2)?.as_str().to_ascii_uppercase();
    let mult: f64 = match unit.as_str() {
        "B" => 1.0,
        "KB" => 1024.0,
        "MB" => 1024.0_f64.powi(2),
        "GB" => 1024.0_f64.powi(3),
        "TB" => 1024.0_f64.powi(4),
        _ => 1.0,
    };
    Some((val * mult).round() as u64)
}

pub fn parse_context_string_to_tokens(raw: &str) -> Option<u64> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r"(?i)^(\d+(?:\.\d+)?)\s*([KM])(?:\s*context(?:\s*window)?)?$").unwrap()
    });
    let cap = re.captures(raw.trim())?;
    let val = cap.get(1)?.as_str().parse::<f64>().ok()?;
    let mult: f64 = if cap.get(2)?.as_str().eq_ignore_ascii_case("m") {
        1024.0 * 1024.0
    } else {
        1024.0
    };
    Some((val * mult).round() as u64)
}

fn parse_compact_number(raw: &str) -> Option<u64> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"(?i)^(\d+(?:\.\d+)?)\s*([KMB])?").unwrap());
    let cleaned = raw.trim().replace(',', "");
    let cap = re.captures(&cleaned)?;
    let val = cap.get(1)?.as_str().parse::<f64>().ok()?;
    let mult = match cap
        .get(2)
        .map(|m| m.as_str().to_ascii_uppercase())
        .as_deref()
    {
        Some("B") => 1_000_000_000.0,
        Some("M") => 1_000_000.0,
        Some("K") => 1_000.0,
        _ => 1.0,
    };
    Some((val * mult).round() as u64)
}

pub fn parse_ollama_search_html(html: &str) -> Vec<ModelSearchResult> {
    static LI_RE: OnceLock<Regex> = OnceLock::new();
    static HREF_RE: OnceLock<Regex> = OnceLock::new();
    static P_RE: OnceLock<Regex> = OnceLock::new();
    static DL_TITLE_RE: OnceLock<Regex> = OnceLock::new();
    static LEGACY_PULL_RE: OnceLock<Regex> = OnceLock::new();
    static SPAN_RE: OnceLock<Regex> = OnceLock::new();
    static PARAM_RE: OnceLock<Regex> = OnceLock::new();
    static UPD_TITLE_RE: OnceLock<Regex> = OnceLock::new();
    static FALLBACK_RE: OnceLock<Regex> = OnceLock::new();

    let li_re = LI_RE.get_or_init(|| Regex::new(r"(?is)<li\b[^>]*>(.*?)</li>").unwrap());
    let href_re = HREF_RE.get_or_init(|| Regex::new(r#"(?i)href="/library/([^"/?#:]+)""#).unwrap());
    let p_re = P_RE.get_or_init(|| Regex::new(r"(?is)<p[^>]*>(.*?)</p>").unwrap());
    let dl_title_re = DL_TITLE_RE.get_or_init(|| {
        Regex::new(r#"(?is)title="([^"]*)downloads"[^>]*>.*?<span[^>]*>(.*?)</span>"#).unwrap()
    });
    let legacy_pull_re =
        LEGACY_PULL_RE.get_or_init(|| Regex::new(r"(?is)x-test-pull-count[^>]*>(.*?)</span>").unwrap());
    let span_re = SPAN_RE.get_or_init(|| Regex::new(r"(?is)<span\b[^>]*>(.*?)</span>").unwrap());
    let param_re = PARAM_RE.get_or_init(|| Regex::new(r"^\d+(?:\.\d+)?[bm]$").unwrap());
    let upd_title_re = UPD_TITLE_RE.get_or_init(|| Regex::new(r#"(?i)title="(Updated [^"]+)""#).unwrap());
    let fallback_re =
        FALLBACK_RE.get_or_init(|| Regex::new(r#"(?i)href="/library/([a-z0-9._-]+)""#).unwrap());

    let mut results = Vec::new();
    let mut seen = HashSet::new();

    for cap in li_re.captures_iter(html) {
        let block = &cap[1];
        let Some(href_cap) = href_re.captures(block) else {
            continue;
        };
        let name = decode_html_entities(&href_cap[1]);
        if name.is_empty() || !seen.insert(name.clone()) {
            continue;
        }
        let summary = p_re
            .captures(block)
            .map(|c| strip_tags(&c[1]))
            .unwrap_or_default();

        let mut downloads = None;
        let mut raw_dl_text = None;
        let mut popularity_score = None;
        if let Some(c) = dl_title_re.captures(block) {
            let exact = parse_compact_number(&c[1]);
            let disp = strip_tags(&c[2]);
            if !disp.is_empty() {
                downloads = Some(format!("{disp} pulls"));
            }
            popularity_score = exact.or_else(|| parse_compact_number(&disp));
            raw_dl_text = Some(disp);
        } else if let Some(c) = legacy_pull_re.captures(block) {
            let count = strip_tags(&c[1]);
            if !count.is_empty() {
                popularity_score = parse_compact_number(&count);
                downloads = Some(count.clone());
                raw_dl_text = Some(count);
            }
        }

        let mut capabilities = Vec::new();
        let mut parameter_sizes = Vec::new();
        for sc in span_re.captures_iter(block) {
            let text = strip_tags(&sc[1]);
            let lower = text.to_ascii_lowercase();
            if matches!(lower.as_str(), "tools" | "vision" | "thinking" | "embedding") {
                if !capabilities.contains(&lower) {
                    capabilities.push(lower);
                }
            } else if raw_dl_text.as_deref() != Some(text.as_str()) && param_re.is_match(&text) {
                let norm = text.to_ascii_uppercase();
                if !parameter_sizes.contains(&norm) {
                    parameter_sizes.push(norm);
                }
            }
        }

        let min_param_billions = parameter_sizes
            .iter()
            .filter_map(|s| parse_parameter_size_to_billions(s))
            .fold(None::<f64>, |acc, v| Some(acc.map_or(v, |a| a.min(v))));

        let updated_at = upd_title_re.captures(block).map(|c| {
            let s = decode_html_entities(&c[1]);
            s.strip_prefix("Updated ")
                .or_else(|| s.strip_prefix("updated "))
                .unwrap_or(&s)
                .to_string()
        });

        results.push(ModelSearchResult {
            id: name.clone(),
            provider_id: "ollama-library".to_string(),
            name: name.clone(),
            summary,
            capabilities,
            downloads,
            popularity_score,
            updated_at,
            url: Some(format!("{OLLAMA_SITE}/library/{name}")),
            parameter_sizes: if parameter_sizes.is_empty() {
                None
            } else {
                Some(parameter_sizes)
            },
            min_param_billions,
            estimated_fit: None,
            variants: None,
        });
    }

    if results.is_empty() {
        for cap in fallback_re.captures_iter(html) {
            let name = cap[1].to_string();
            if !name.is_empty() && seen.insert(name.clone()) {
                results.push(ModelSearchResult {
                    id: name.clone(),
                    provider_id: "ollama-library".to_string(),
                    name: name.clone(),
                    summary: "Ollama Library model".to_string(),
                    capabilities: Vec::new(),
                    downloads: None,
                    popularity_score: None,
                    updated_at: None,
                    url: Some(format!("{OLLAMA_SITE}/library/{name}")),
                    parameter_sizes: None,
                    min_param_billions: None,
                    estimated_fit: None,
                    variants: None,
                });
            }
        }
    }

    results
}

fn build_variant_from_snippet(model_name: &str, tag: &str, snippet: &str) -> ModelVariant {
    static COL_RE: OnceLock<Regex> = OnceLock::new();
    static SIZE_RE: OnceLock<Regex> = OnceLock::new();
    static CTX_RE: OnceLock<Regex> = OnceLock::new();
    static PARAM_RE: OnceLock<Regex> = OnceLock::new();
    static QUANT_RE: OnceLock<Regex> = OnceLock::new();

    let col_re = COL_RE.get_or_init(|| {
        Regex::new(r#"(?is)<p\b[^>]*class="[^"]*col-span-2[^"]*"[^>]*>(.*?)</p>"#).unwrap()
    });
    let size_re = SIZE_RE.get_or_init(|| Regex::new(r"(?i)\b(\d+(?:\.\d+)?\s*(?:KB|MB|GB|TB))\b").unwrap());
    let ctx_re = CTX_RE.get_or_init(|| {
        Regex::new(r"(?i)\b(\d+(?:\.\d+)?\s*[KM])\s*context(?:\s*window)?\b").unwrap()
    });
    let param_re = PARAM_RE.get_or_init(|| Regex::new(r"(?i)(?:^|-)(\d+(?:\.\d+)?[bm])(?:-|$)").unwrap());
    let quant_re = QUANT_RE.get_or_init(|| {
        Regex::new(r"(?i)(?:^|-)(q\d(?:_[a-z0-9]+)*|iq\d(?:_[a-z0-9]+)*|fp16|bf16|nvfp4|mxfp4|mxfp8)(?:-|$)")
            .unwrap()
    });

    let desktop_section = snippet
        .split("class=\"hidden md:flex")
        .nth(1)
        .unwrap_or(snippet);
    let cols: Vec<String> = col_re
        .captures_iter(desktop_section)
        .map(|c| strip_tags(&c[1]))
        .collect();

    let mut size_bytes = cols.first().and_then(|s| parse_size_string_to_bytes(s));
    let mut context_length = cols.get(1).and_then(|s| parse_context_string_to_tokens(s));

    if size_bytes.is_none() {
        size_bytes = size_re
            .captures(snippet)
            .and_then(|c| parse_size_string_to_bytes(&c[1]));
    }
    if context_length.is_none() {
        context_length = ctx_re
            .captures(snippet)
            .and_then(|c| parse_context_string_to_tokens(&c[1]));
    }

    ModelVariant {
        id: tag.to_string(),
        label: tag.to_string(),
        parameter_size: param_re
            .captures(tag)
            .map(|c| c[1].to_ascii_uppercase()),
        quantization: quant_re
            .captures(tag)
            .map(|c| c[1].to_ascii_uppercase()),
        size_bytes,
        context_length,
        pull_ref: format!("{model_name}:{tag}"),
        fit: None,
    }
}

pub fn parse_ollama_tags_html(model_name: &str, html: &str) -> Vec<ModelVariant> {
    let tag_re =
        Regex::new(&format!(r#"(?i)href="/library/{}:([^"]+)""#, regex::escape(model_name)))
            .unwrap();
    let mut variants = Vec::new();
    let mut seen = HashSet::new();

    for chunk in html.split("<div class=\"group px-4 py-3\">").skip(1) {
        if let Some(cap) = tag_re.captures(chunk) {
            let tag = decode_html_entities(&cap[1]);
            if !tag.is_empty() && seen.insert(tag.clone()) {
                variants.push(build_variant_from_snippet(model_name, &tag, chunk));
            }
        }
    }

    if variants.is_empty() {
        let matches: Vec<(usize, String)> = tag_re
            .captures_iter(html)
            .filter_map(|c| {
                let m = c.get(0)?;
                Some((m.start(), decode_html_entities(&c[1])))
            })
            .collect();
        for i in 0..matches.len() {
            let (start, ref tag) = matches[i];
            if tag.is_empty() || !seen.insert(tag.clone()) {
                continue;
            }
            let end = matches
                .get(i + 1)
                .map(|(idx, _)| *idx)
                .unwrap_or(html.len())
                .min(start + 3000)
                .min(html.len());
            variants.push(build_variant_from_snippet(model_name, tag, &html[start..end]));
        }
    }

    if variants.is_empty() {
        variants.push(ModelVariant {
            id: "latest".to_string(),
            label: "latest".to_string(),
            quantization: None,
            parameter_size: None,
            size_bytes: None,
            context_length: None,
            pull_ref: format!("{model_name}:latest"),
            fit: None,
        });
    }

    variants
}

fn hf_parameter_sizes(repo_name: &str) -> Vec<String> {
    static PARAM_RE: OnceLock<Regex> = OnceLock::new();
    let re = PARAM_RE.get_or_init(|| Regex::new(r"(?i)(?:^|[-_.])(\d+(?:\.\d+)?[bm])").unwrap());
    let mut sizes = Vec::new();
    for captures in re.captures_iter(repo_name) {
        let size = captures.get(1).unwrap();
        let suffix = &repo_name[size.end()..];
        if suffix.is_empty() || suffix.starts_with(['-', '_', '.']) {
            let label = size.as_str().to_ascii_uppercase();
            if !sizes.contains(&label) {
                sizes.push(label);
            }
        }
    }
    sizes
}

pub fn extract_gguf_quantization(filename: &str) -> Option<String> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r"(?i)(?:[-_.])((?:IQ|Q)\d(?:_[A-Z0-9]+)*|F16|F32|BF16|MXFP4|TQ\d(?:_\d)?)(?:-\d+-of-\d+)?$")
            .unwrap()
    });
    let base = filename
        .strip_suffix(".gguf")
        .or_else(|| filename.strip_suffix(".GGUF"))
        .unwrap_or(filename);
    re.captures(base)
        .map(|c| c[1].to_ascii_uppercase())
}

#[derive(Deserialize)]
struct HfModelItem {
    id: String,
    downloads: Option<u64>,
    likes: Option<u64>,
    #[serde(rename = "lastModified")]
    last_modified: Option<String>,
    tags: Option<Vec<String>>,
    pipeline_tag: Option<String>,
}

#[derive(Deserialize)]
struct HfLfs {
    size: Option<u64>,
}

#[derive(Deserialize)]
struct HfTreeItem {
    #[serde(rename = "type")]
    item_type: String,
    path: String,
    size: Option<u64>,
    lfs: Option<HfLfs>,
}

fn infer_hf_capabilities(repo_id: &str, tags: &[String]) -> Vec<String> {
    let lower: HashSet<String> = tags.iter().map(|t| t.to_ascii_lowercase()).collect();
    let lower_name = repo_id.to_ascii_lowercase();
    let mut caps = Vec::new();
    if lower.contains("vision")
        || lower.contains("image-text-to-text")
        || lower.contains("multimodal")
        || lower_name.contains("-vl")
        || lower_name.contains("vision")
    {
        caps.push("vision".to_string());
    }
    if lower.contains("tool-use")
        || lower.contains("function-calling")
        || lower.contains("tools")
        || lower_name.contains("tool")
        || lower_name.contains("hermes")
    {
        caps.push("tools".to_string());
    }
    if lower.contains("reasoning")
        || lower.contains("thinking")
        || lower_name.contains("qwq")
        || lower_name.contains("-r1")
        || lower_name.contains("thinking")
    {
        caps.push("thinking".to_string());
    }
    if lower.contains("feature-extraction")
        || lower.contains("sentence-similarity")
        || lower_name.contains("embed")
    {
        caps.push("embedding".to_string());
    }
    caps
}

fn format_compact_count(count: Option<u64>) -> Option<String> {
    let c = count?;
    if c >= 1_000_000 {
        Some(format!("{:.1}M", c as f64 / 1_000_000.0))
    } else if c >= 1_000 {
        Some(format!("{:.1}K", c as f64 / 1_000.0))
    } else {
        Some(c.to_string())
    }
}

pub struct ProviderRegistry {
    config: Arc<ConfigStore>,
}

impl ProviderRegistry {
    pub fn new(config: Arc<ConfigStore>) -> Self {
        Self { config }
    }

    pub async fn search_provider(
        &self,
        client: &reqwest::Client,
        provider_id: &str,
        query: ModelSearchQuery,
        hardware: Option<&HardwareInfo>,
    ) -> Result<Vec<ModelSearchResult>> {
        let provider = self
            .config
            .list_providers()
            .into_iter()
            .find(|p| p.id == provider_id)
            .ok_or_else(|| anyhow!("Unknown provider \"{provider_id}\""))?;

        match provider.provider_type.as_str() {
            "ollama-registry" => {
                let mut url = format!("{OLLAMA_SITE}/search");
                let mut params = Vec::new();
                if !query.query.trim().is_empty() {
                    params.push(format!("q={}", urlencoding::encode(query.query.trim())));
                }
                if let Some(cap) = query.capabilities.as_ref().and_then(|c| c.first()) {
                    params.push(format!("c={}", urlencoding::encode(cap)));
                }
                if !params.is_empty() {
                    url.push('?');
                    url.push_str(&params.join("&"));
                }
                let resp = client
                    .get(url)
                    .header("User-Agent", "OllamaStudio/1.0")
                    .timeout(Duration::from_secs(8))
                    .send()
                    .await?;
                if !resp.status().is_success() {
                    return Err(anyhow!(
                        "Ollama Library search failed: HTTP {}",
                        resp.status()
                    ));
                }
                let html = resp.text().await?;
                let limit = query.limit.unwrap_or(30);
                let mut results = parse_ollama_search_html(&html);
                results.truncate(limit);
                if let Some(hw) = hardware {
                    for r in &mut results {
                        if let Some(b) = r.min_param_billions {
                            r.estimated_fit =
                                Some(estimate_memory_fit(Some(estimate_q4_bytes_from_billions(b)), hw));
                        }
                    }
                }
                Ok(results)
            }
            "huggingface" => {
                let token = self.config.get_provider_api_key(&provider.id);
                let mut url = format!(
                    "{HF_API_BASE}/models?filter=gguf&sort=downloads&direction=-1&limit={}",
                    query.limit.unwrap_or(35)
                );
                if !query.query.trim().is_empty() {
                    url.push_str(&format!("&search={}", urlencoding::encode(query.query.trim())));
                }
                let mut req = client
                    .get(url)
                    .header("User-Agent", "OllamaStudio/1.0")
                    .timeout(Duration::from_secs(8));
                if let Some(tok) = token {
                    req = req.header("Authorization", format!("Bearer {tok}"));
                }
                let resp = req.send().await?;
                if !resp.status().is_success() {
                    return Err(anyhow!(
                        "Hugging Face search failed: HTTP {}",
                        resp.status()
                    ));
                }
                let items: Vec<HfModelItem> = resp.json().await?;
                Ok(items
                    .into_iter()
                    .map(|item| {
                        let caps =
                            infer_hf_capabilities(&item.id, item.tags.as_deref().unwrap_or(&[]));
                        let repo_name = item.id.rsplit('/').next().unwrap_or(&item.id);
                        let sizes = hf_parameter_sizes(repo_name);
                        let min_b = sizes
                            .iter()
                            .filter_map(|s| parse_parameter_size_to_billions(s))
                            .fold(None::<f64>, |acc, v| Some(acc.map_or(v, |a| a.min(v))));
                        let est = hardware.and_then(|hw| {
                            min_b.map(|b| {
                                estimate_memory_fit(Some(estimate_q4_bytes_from_billions(b)), hw)
                            })
                        });
                        ModelSearchResult {
                            id: item.id.clone(),
                            provider_id: "huggingface".to_string(),
                            name: item.id.clone(),
                            summary: match item.pipeline_tag {
                                Some(pt) => format!("GGUF · {pt} · {} likes", item.likes.unwrap_or(0)),
                                None => format!("GGUF repository · {} likes", item.likes.unwrap_or(0)),
                            },
                            capabilities: caps,
                            downloads: format_compact_count(item.downloads)
                                .map(|d| format!("{d} downloads")),
                            popularity_score: item.downloads,
                            updated_at: item
                                .last_modified
                                .map(|s| s.chars().take(10).collect()),
                            url: Some(format!("https://huggingface.co/{}", item.id)),
                            parameter_sizes: if sizes.is_empty() { None } else { Some(sizes) },
                            min_param_billions: min_b,
                            estimated_fit: est,
                            variants: None,
                        }
                    })
                    .collect())
            }
            "oci-registry" => {
                let q = query.query.trim();
                if q.is_empty() {
                    return Ok(Vec::new());
                }
                let host = provider
                    .registry_host
                    .as_deref()
                    .or(provider.base_url.as_deref())
                    .unwrap_or("")
                    .trim_start_matches("https://")
                    .trim_start_matches("http://")
                    .trim_end_matches('/');
                let full_ref = if !host.is_empty() && !q.starts_with(host) {
                    format!("{host}/{q}")
                } else {
                    q.to_string()
                };
                Ok(vec![ModelSearchResult {
                    id: full_ref.clone(),
                    provider_id: provider.id,
                    name: full_ref.clone(),
                    summary: format!(
                        "Direct pull from custom registry {}",
                        if host.is_empty() { &provider.name } else { host }
                    ),
                    capabilities: Vec::new(),
                    downloads: None,
                    popularity_score: None,
                    updated_at: None,
                    url: None,
                    parameter_sizes: None,
                    min_param_billions: None,
                    estimated_fit: None,
                    variants: Some(vec![ModelVariant {
                        id: "direct".to_string(),
                        label: full_ref.clone(),
                        quantization: None,
                        parameter_size: None,
                        size_bytes: None,
                        context_length: None,
                        pull_ref: full_ref,
                        fit: None,
                    }]),
                }])
            }
            _ => Ok(Vec::new()),
        }
    }

    pub async fn get_provider_variants(
        &self,
        client: &reqwest::Client,
        provider_id: &str,
        model_id: &str,
        hardware: &HardwareInfo,
    ) -> Result<Vec<ModelVariant>> {
        let provider = self
            .config
            .list_providers()
            .into_iter()
            .find(|p| p.id == provider_id)
            .ok_or_else(|| anyhow!("Unknown provider \"{provider_id}\""))?;

        match provider.provider_type.as_str() {
            "ollama-registry" => {
                let url = format!(
                    "{OLLAMA_SITE}/library/{}/tags",
                    urlencoding::encode(model_id)
                );
                let resp = client
                    .get(url)
                    .header("User-Agent", "OllamaStudio/1.0")
                    .timeout(Duration::from_secs(8))
                    .send()
                    .await?;
                if !resp.status().is_success() {
                    return Err(anyhow!(
                        "Failed to fetch tags for \"{model_id}\": HTTP {}",
                        resp.status()
                    ));
                }
                let html = resp.text().await?;
                Ok(parse_ollama_tags_html(model_id, &html)
                    .into_iter()
                    .map(|mut v| {
                        v.fit = Some(estimate_memory_fit(v.size_bytes, hardware));
                        v
                    })
                    .collect())
            }
            "huggingface" => {
                let token = self.config.get_provider_api_key(&provider.id);
                let encoded = model_id
                    .split('/')
                    .map(|seg| urlencoding::encode(seg).into_owned())
                    .collect::<Vec<_>>()
                    .join("/");
                let mut req = client
                    .get(format!("{HF_API_BASE}/models/{encoded}/tree/main?recursive=true"))
                    .header("User-Agent", "OllamaStudio/1.0")
                    .timeout(Duration::from_secs(8));
                if let Some(tok) = token {
                    req = req.header("Authorization", format!("Bearer {tok}"));
                }
                let resp = req.send().await?;
                if !resp.status().is_success() {
                    return Err(anyhow!(
                        "Failed to fetch GGUF files for \"{model_id}\": HTTP {}",
                        resp.status()
                    ));
                }
                let items: Vec<HfTreeItem> = resp.json().await?;
                let mut by_key: HashMap<String, (String, Option<String>, u64, usize)> =
                    HashMap::new();
                for item in items {
                    let lower = item.path.to_ascii_lowercase();
                    if item.item_type != "file"
                        || !lower.ends_with(".gguf")
                        || lower.contains("mmproj")
                    {
                        continue;
                    }
                    let sz = item
                        .lfs
                        .and_then(|l| l.size)
                        .or(item.size)
                        .unwrap_or(0);
                    let quant = extract_gguf_quantization(&item.path);
                    let key = quant.clone().unwrap_or_else(|| item.path.clone());
                    let label = quant
                        .clone()
                        .unwrap_or_else(|| item.path.rsplit('/').next().unwrap_or(&item.path).to_string());
                    by_key
                        .entry(key)
                        .and_modify(|e| {
                            e.2 += sz;
                            e.3 += 1;
                        })
                        .or_insert((label, quant, sz, 1));
                }

                let mut variants: Vec<ModelVariant> = by_key
                    .into_iter()
                    .map(|(k, (label, quant, total, shards))| {
                        let size_opt = if total > 0 { Some(total) } else { None };
                        let pull_ref = match &quant {
                            Some(q) => format!("hf.co/{model_id}:{q}"),
                            None => format!("hf.co/{model_id}"),
                        };
                        ModelVariant {
                            id: k,
                            label: if shards > 1 {
                                format!("{label} ({shards} shards)")
                            } else {
                                label
                            },
                            quantization: quant,
                            parameter_size: None,
                            size_bytes: size_opt,
                            context_length: None,
                            pull_ref,
                            fit: Some(estimate_memory_fit(size_opt, hardware)),
                        }
                    })
                    .collect();
                variants.sort_by_key(|v| v.size_bytes.unwrap_or(0));
                if variants.is_empty() {
                    variants.push(ModelVariant {
                        id: "default".to_string(),
                        label: "Default (hf.co auto-select)".to_string(),
                        quantization: None,
                        parameter_size: None,
                        size_bytes: None,
                        context_length: None,
                        pull_ref: format!("hf.co/{model_id}"),
                        fit: Some(estimate_memory_fit(None, hardware)),
                    });
                }
                Ok(variants)
            }
            "oci-registry" => Ok(vec![ModelVariant {
                id: "direct".to_string(),
                label: model_id.to_string(),
                quantization: None,
                parameter_size: None,
                size_bytes: None,
                context_length: None,
                pull_ref: model_id.to_string(),
                fit: None,
            }]),
            _ => Ok(Vec::new()),
        }
    }

    async fn fetch_cloud_models(
        &self,
        client: &reqwest::Client,
        provider: &ProviderConfig,
    ) -> Result<Vec<InferenceModel>> {
        let api_key = self.config.get_provider_api_key(&provider.id);
        let base_url = provider
            .base_url
            .as_deref()
            .unwrap_or("")
            .trim_end_matches('/');

        match provider.provider_type.as_str() {
            "openai" | "openrouter" | "openai-compatible" => {
                if base_url.is_empty() {
                    return Ok(Vec::new());
                }
                if provider.provider_type != "openai-compatible" && api_key.is_none() {
                    return Ok(Vec::new());
                }
                let mut req = client
                    .get(format!("{base_url}/models"))
                    .timeout(Duration::from_secs(6));
                if let Some(key) = api_key {
                    req = req.header("Authorization", format!("Bearer {key}"));
                }
                let resp = req.send().await?;
                if !resp.status().is_success() {
                    return Err(anyhow!("HTTP {}", resp.status()));
                }
                let payload: serde_json::Value = resp.json().await?;
                let is_local = base_url.contains("127.0.0.1") || base_url.contains("localhost");
                let mut models: Vec<InferenceModel> = payload
                    .get("data")
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|m| {
                                let id = m.get("id")?.as_str()?.to_string();
                                Some(InferenceModel {
                                    display_name: id.clone(),
                                    id,
                                    provider_id: provider.id.clone(),
                                    provider_name: provider.name.clone(),
                                    provider_type: provider.provider_type.clone(),
                                    is_local,
                                    capabilities: Vec::new(),
                                    size_bytes: None,
                                    context_length: m
                                        .get("context_length")
                                        .and_then(|c| c.as_u64()),
                                    host_id: None,
                                })
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                models.sort_by(|a, b| a.display_name.cmp(&b.display_name));
                Ok(models)
            }
            "anthropic" => {
                let Some(key) = api_key else {
                    return Ok(Vec::new());
                };
                if base_url.is_empty() {
                    return Ok(Vec::new());
                }
                let resp = client
                    .get(format!("{base_url}/models"))
                    .header("x-api-key", key)
                    .header("anthropic-version", "2023-06-01")
                    .timeout(Duration::from_secs(6))
                    .send()
                    .await?;
                if !resp.status().is_success() {
                    return Err(anyhow!("HTTP {}", resp.status()));
                }
                let payload: serde_json::Value = resp.json().await?;
                let models: Vec<InferenceModel> = payload
                    .get("data")
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|m| {
                                let id = m.get("id")?.as_str()?.to_string();
                                let display = m
                                    .get("display_name")
                                    .and_then(|s| s.as_str())
                                    .map(ToString::to_string)
                                    .unwrap_or_else(|| id.clone());
                                Some(InferenceModel {
                                    id,
                                    provider_id: provider.id.clone(),
                                    provider_name: provider.name.clone(),
                                    provider_type: provider.provider_type.clone(),
                                    display_name: display,
                                    is_local: false,
                                    capabilities: vec!["tools".into(), "vision".into()],
                                    size_bytes: None,
                                    context_length: None,
                                    host_id: None,
                                })
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                if !models.is_empty() {
                    return Ok(models);
                }
                Ok(provider
                    .default_models
                    .clone()
                    .unwrap_or_default()
                    .into_iter()
                    .map(|id| InferenceModel {
                        display_name: id.clone(),
                        id,
                        provider_id: provider.id.clone(),
                        provider_name: provider.name.clone(),
                        provider_type: provider.provider_type.clone(),
                        is_local: false,
                        capabilities: vec!["tools".into(), "vision".into()],
                        size_bytes: None,
                        context_length: None,
                        host_id: None,
                    })
                    .collect())
            }
            "google-gemini" => {
                let Some(key) = api_key else {
                    return Ok(Vec::new());
                };
                if base_url.is_empty() {
                    return Ok(Vec::new());
                }
                let resp = client
                    .get(format!("{base_url}/models?key={}", urlencoding::encode(&key)))
                    .timeout(Duration::from_secs(6))
                    .send()
                    .await?;
                if !resp.status().is_success() {
                    return Err(anyhow!("HTTP {}", resp.status()));
                }
                let payload: serde_json::Value = resp.json().await?;
                Ok(payload
                    .get("models")
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|m| {
                                let methods = m.get("supportedGenerationMethods")?.as_array()?;
                                if !methods
                                    .iter()
                                    .any(|x| x.as_str() == Some("generateContent"))
                                {
                                    return None;
                                }
                                let raw_name = m.get("name")?.as_str()?;
                                let clean_id = raw_name
                                    .strip_prefix("models/")
                                    .unwrap_or(raw_name)
                                    .to_string();
                                let display = m
                                    .get("displayName")
                                    .and_then(|s| s.as_str())
                                    .map(ToString::to_string)
                                    .unwrap_or_else(|| clean_id.clone());
                                Some(InferenceModel {
                                    id: clean_id,
                                    provider_id: provider.id.clone(),
                                    provider_name: provider.name.clone(),
                                    provider_type: provider.provider_type.clone(),
                                    display_name: display,
                                    is_local: false,
                                    capabilities: vec!["tools".into(), "vision".into()],
                                    size_bytes: None,
                                    context_length: m
                                        .get("inputTokenLimit")
                                        .and_then(|v| v.as_u64()),
                                    host_id: None,
                                })
                            })
                            .collect()
                    })
                    .unwrap_or_default())
            }
            _ => Ok(Vec::new()),
        }
    }

    pub async fn test_provider(
        &self,
        client: &reqwest::Client,
        provider_id: &str,
    ) -> ProviderTestResult {
        let Some(provider) = self
            .config
            .list_providers()
            .into_iter()
            .find(|p| p.id == provider_id)
        else {
            return ProviderTestResult {
                ok: false,
                message: "Provider not found".to_string(),
                model_count: None,
            };
        };

        match provider.provider_type.as_str() {
            "ollama-registry" => {
                match self
                    .search_provider(
                        client,
                        provider_id,
                        ModelSearchQuery {
                            query: "llama".into(),
                            capabilities: None,
                            limit: Some(3),
                        },
                        None,
                    )
                    .await
                {
                    Ok(res) => ProviderTestResult {
                        ok: true,
                        message: format!(
                            "Connected to Ollama Library ({} sample models fetched)",
                            res.len()
                        ),
                        model_count: None,
                    },
                    Err(e) => ProviderTestResult {
                        ok: false,
                        message: e.to_string(),
                        model_count: None,
                    },
                }
            }
            "huggingface" => {
                match self
                    .search_provider(
                        client,
                        provider_id,
                        ModelSearchQuery {
                            query: "qwen".into(),
                            capabilities: None,
                            limit: Some(3),
                        },
                        None,
                    )
                    .await
                {
                    Ok(res) => ProviderTestResult {
                        ok: true,
                        message: format!(
                            "Connected to Hugging Face Hub ({} sample GGUF repos fetched)",
                            res.len()
                        ),
                        model_count: None,
                    },
                    Err(e) => ProviderTestResult {
                        ok: false,
                        message: e.to_string(),
                        model_count: None,
                    },
                }
            }
            "oci-registry" => {
                let host = provider.registry_host.or(provider.base_url);
                ProviderTestResult {
                    ok: host.is_some(),
                    message: host
                        .map(|h| format!("Registry configured: {h}"))
                        .unwrap_or_else(|| "Please set a registry hostname".to_string()),
                    model_count: None,
                }
            }
            _ => match self.fetch_cloud_models(client, &provider).await {
                Ok(models) => ProviderTestResult {
                    ok: true,
                    message: format!(
                        "Authenticated successfully ({} models available)",
                        models.len()
                    ),
                    model_count: Some(models.len()),
                },
                Err(e) => ProviderTestResult {
                    ok: false,
                    message: e.to_string(),
                    model_count: None,
                },
            },
        }
    }

    pub async fn list_all_inference_models(
        &self,
        client: &reqwest::Client,
        hardware: &HardwareInfo,
        active_host_id: Option<&str>,
    ) -> Vec<InferenceModel> {
        let mut results = Vec::new();

        let mut hosts = self.config.list_hosts();
        hosts.sort_by(|a, b| {
            let a_active = active_host_id == Some(a.id.as_str());
            let b_active = active_host_id == Some(b.id.as_str());
            b_active
                .cmp(&a_active)
                .then_with(|| (b.is_default == Some(true)).cmp(&(a.is_default == Some(true))))
        });

        for host in hosts {
            if let Ok(models) =
                list_ollama_models(client, hardware, Some(&host.url), host.headers.as_ref()).await
            {
                for m in models {
                    results.push(InferenceModel {
                        id: m.name.clone(),
                        provider_id: format!("ollama-host:{}", host.id),
                        provider_name: host.name.clone(),
                        provider_type: "ollama-host".to_string(),
                        display_name: m.name,
                        is_local: host.is_local,
                        capabilities: Vec::new(),
                        size_bytes: Some(m.size),
                        context_length: None,
                        host_id: Some(host.id.clone()),
                    });
                }
            }
        }

        let providers: Vec<ProviderConfig> = self
            .config
            .list_providers()
            .into_iter()
            .filter(|p| p.enabled && p.supports_inference)
            .collect();

        for provider in providers {
            match self.fetch_cloud_models(client, &provider).await {
                Ok(models) => results.extend(models),
                Err(_) => {
                    if provider.has_api_key {
                        for id in provider.default_models.unwrap_or_default() {
                            results.push(InferenceModel {
                                display_name: id.clone(),
                                id,
                                provider_id: provider.id.clone(),
                                provider_name: provider.name.clone(),
                                provider_type: provider.provider_type.clone(),
                                is_local: false,
                                capabilities: Vec::new(),
                                size_bytes: None,
                                context_length: None,
                                host_id: None,
                            });
                        }
                    }
                }
            }
        }

        results
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_delimited_hf_parameter_sizes() {
        assert_eq!(hf_parameter_sizes("7B-1.5B_350m.7b-GGUF"), ["7B", "1.5B", "350M"]);
        assert!(hf_parameter_sizes("abc7b-4bytes-GGUF").is_empty());
    }

    #[test]
    fn parses_gguf_quant_and_size_helpers() {
        assert_eq!(
            extract_gguf_quantization("Qwen2.5-14B-Q4_K_M.gguf").as_deref(),
            Some("Q4_K_M")
        );
        assert_eq!(
            extract_gguf_quantization("model-IQ4_XS-00001-of-00003.gguf").as_deref(),
            Some("IQ4_XS")
        );
        assert_eq!(parse_context_string_to_tokens("128K"), Some(131072));
        assert!(parse_size_string_to_bytes("4.7GB").unwrap() > 4_000_000_000);
    }
}
