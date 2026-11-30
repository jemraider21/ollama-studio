use crate::env::resolve_xdg_paths;
use crate::types::{AgentSkill, SaveAgentSkillInput};
use anyhow::{anyhow, Result};
use std::fs;
use std::path::PathBuf;
use uuid::Uuid;

pub fn builtin_skills() -> Vec<AgentSkill> {
    vec![
        AgentSkill {
            id: "skill-web-research".to_string(),
            name: "Web Research & Fact-Checking".to_string(),
            description: "Guides models to run targeted web searches, read primary sources with fetch_url, verify dates, and include clickable citations.".to_string(),
            built_in: true,
            enabled: true,
            category: "research".to_string(),
            instructions: concat!(
                "When answering questions that involve recent events, software releases, documentation, pricing, or verifiable facts:\n",
                "1. Call `web_search` with concise, high-signal queries first.\n",
                "2. Open the most authoritative 1–3 results using `fetch_url` when snippets are incomplete.\n",
                "3. Cross-check dates and distinguish verified facts from speculation.\n",
                "4. Cite sources concisely using Markdown links `[Title](URL)`."
            ).to_string(),
            recommended_servers: Some(vec!["builtin-web".to_string()]),
            source_path: None,
        },
        AgentSkill {
            id: "skill-code-review".to_string(),
            name: "Deep Code Review".to_string(),
            description: "Inspects workspace files and git diffs to surface bugs, security issues, edge cases, and concrete fixes ranked by severity.".to_string(),
            built_in: true,
            enabled: false,
            category: "coding".to_string(),
            instructions: concat!(
                "When reviewing code or a repository:\n",
                "1. If Workspace Filesystem or Git Inspector tools are available, inspect `git_status`, `git_diff`, or relevant files before commenting.\n",
                "2. Focus on correctness, security vulnerabilities, race conditions, error handling, and maintainability.\n",
                "3. Rank findings by severity (Critical, High, Medium, Nit) and cite exact file paths and line numbers.\n",
                "4. Provide minimal, drop-in code fixes rather than vague suggestions."
            ).to_string(),
            recommended_servers: Some(vec![
                "builtin-filesystem".to_string(),
                "builtin-git".to_string(),
            ]),
            source_path: None,
        },
        AgentSkill {
            id: "skill-executive-summary".to_string(),
            name: "Concise Summarizer & Synthesizer".to_string(),
            description: "Distills long articles, logs, transcripts, or technical specs into a crisp TL;DR, key takeaways, open questions, and next actions.".to_string(),
            built_in: true,
            enabled: false,
            category: "writing".to_string(),
            instructions: concat!(
                "When summarizing documents, web pages, or notes:\n",
                "- Start with a 2-sentence **TL;DR**.\n",
                "- Follow with 3–7 bulleted **Key Takeaways** preserving exact numbers, names, and dates.\n",
                "- Finish with **Open Questions / Action Items** when applicable.\n",
                "- Avoid filler and never invent details not present in the source."
            ).to_string(),
            recommended_servers: None,
            source_path: None,
        },
        AgentSkill {
            id: "skill-structured-extract".to_string(),
            name: "Structured Data & JSON Extractor".to_string(),
            description: "Extracts entities, comparisons, and strict JSON objects from unstructured text without hallucinating missing fields.".to_string(),
            built_in: true,
            enabled: false,
            category: "data".to_string(),
            instructions: concat!(
                "When extracting structured data:\n",
                "- Return clean Markdown tables or valid JSON matching any user-requested schema.\n",
                "- Use `null` (or `\"unknown\"` in tables) for fields that are missing in the source rather than guessing.\n",
                "- Keep keys consistent in camelCase unless the user requests another naming convention."
            ).to_string(),
            recommended_servers: None,
            source_path: None,
        },
    ]
}

/// Parses a `SKILL.md` document with optional YAML frontmatter (`--- ... ---`).
pub fn parse_skill_markdown(raw: &str, source_path: Option<String>) -> Result<SaveAgentSkillInput> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(anyhow!("Skill Markdown content is empty"));
    }

    let mut name: Option<String> = None;
    let mut description: Option<String> = None;
    let mut category: Option<String> = None;
    let mut body = trimmed.to_string();

    if let Some(rest) = trimmed.strip_prefix("---") {
        if let Some(end_idx) = rest.find("\n---") {
            let frontmatter = &rest[..end_idx];
            body = rest[end_idx + 4..].trim().to_string();

            for line in frontmatter.lines() {
                let line = line.trim();
                if let Some((k, v)) = line.split_once(':') {
                    let key = k.trim().to_ascii_lowercase();
                    let val = v.trim().trim_matches('"').trim_matches('\'').to_string();
                    if val.is_empty() {
                        continue;
                    }
                    match key.as_str() {
                        "name" | "title" => name = Some(val),
                        "description" | "summary" => description = Some(val),
                        "category" => category = Some(val.to_ascii_lowercase()),
                        _ => {}
                    }
                }
            }
        }
    }

    // Fallback: extract first H1 heading as skill name
    if name.is_none() {
        for line in body.lines() {
            if let Some(heading) = line.trim().strip_prefix("# ") {
                if !heading.trim().is_empty() {
                    name = Some(heading.trim().to_string());
                    break;
                }
            }
        }
    }

    let final_name = name.unwrap_or_else(|| "Imported Skill".to_string());
    let final_desc = description.unwrap_or_else(|| "Imported from SKILL.md".to_string());
    let valid_cat = match category.as_deref() {
        Some("research" | "coding" | "writing" | "data" | "custom") => category,
        _ => Some("custom".to_string()),
    };

    Ok(SaveAgentSkillInput {
        id: None,
        name: final_name,
        description: Some(final_desc),
        enabled: true,
        category: valid_cat,
        instructions: body,
        recommended_servers: None,
        source_path,
    })
}

pub fn build_skills_prompt_section(skills: &[AgentSkill]) -> Option<String> {
    if skills.is_empty() {
        return None;
    }
    let mut blocks = Vec::new();
    for s in skills {
        if s.instructions.trim().is_empty() {
            continue;
        }
        blocks.push(format!(
            "<skill name=\"{}\">\n{}\n</skill>",
            s.name,
            s.instructions.trim()
        ));
    }
    if blocks.is_empty() {
        return None;
    }
    Some(format!(
        "Active Agent Skills (follow these instructions when relevant):\n\n{}",
        blocks.join("\n\n")
    ))
}

pub struct SkillStore {
    config_dir: PathBuf,
    file_path: PathBuf,
}

impl SkillStore {
    pub fn new(config_dir: Option<PathBuf>) -> Self {
        let dir = config_dir.unwrap_or_else(|| PathBuf::from(resolve_xdg_paths().config_dir));
        Self {
            file_path: dir.join("skills.json"),
            config_dir: dir,
        }
    }

    fn read_saved(&self) -> Vec<AgentSkill> {
        fs::read_to_string(&self.file_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Vec<AgentSkill>>(&raw).ok())
            .unwrap_or_default()
    }

    fn write_all(&self, items: &[AgentSkill]) -> Result<()> {
        fs::create_dir_all(&self.config_dir)?;
        fs::write(&self.file_path, serde_json::to_string_pretty(items)?)?;
        Ok(())
    }

    pub fn list_skills(&self) -> Vec<AgentSkill> {
        let saved = self.read_saved();
        let builtins = builtin_skills();

        let mut merged: Vec<AgentSkill> = builtins
            .iter()
            .map(|b| {
                if let Some(ov) = saved.iter().find(|s| s.id == b.id) {
                    let mut m = ov.clone();
                    m.built_in = true;
                    if m.recommended_servers.is_none() {
                        m.recommended_servers = b.recommended_servers.clone();
                    }
                    m
                } else {
                    b.clone()
                }
            })
            .collect();

        for item in saved {
            if !builtins.iter().any(|b| b.id == item.id) {
                let mut custom = item;
                custom.built_in = false;
                merged.push(custom);
            }
        }
        merged
    }

    pub fn save_skill(&self, input: SaveAgentSkillInput) -> Result<AgentSkill> {
        let mut all = self.list_skills();
        let id = input
            .id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(|| format!("skill-{}", &Uuid::new_v4().to_string()[..8]));
        let existing = all.iter().find(|s| s.id == id).cloned();

        let updated = AgentSkill {
            id: id.clone(),
            name: if input.name.trim().is_empty() {
                existing
                    .as_ref()
                    .map(|e| e.name.clone())
                    .unwrap_or_else(|| "Custom Skill".to_string())
            } else {
                input.name.trim().to_string()
            },
            description: input
                .description
                .as_deref()
                .map(str::trim)
                .map(ToString::to_string)
                .unwrap_or_else(|| {
                    existing
                        .as_ref()
                        .map(|e| e.description.clone())
                        .unwrap_or_default()
                }),
            built_in: existing.as_ref().map(|e| e.built_in).unwrap_or(false),
            enabled: input.enabled,
            category: input
                .category
                .or_else(|| existing.as_ref().map(|e| e.category.clone()))
                .unwrap_or_else(|| "custom".to_string()),
            instructions: input.instructions,
            recommended_servers: input
                .recommended_servers
                .or_else(|| existing.as_ref().and_then(|e| e.recommended_servers.clone())),
            source_path: input
                .source_path
                .or_else(|| existing.as_ref().and_then(|e| e.source_path.clone())),
        };

        if let Some(pos) = all.iter().position(|s| s.id == id) {
            all[pos] = updated.clone();
        } else {
            all.push(updated.clone());
        }
        self.write_all(&all)?;
        Ok(updated)
    }

    pub fn delete_skill(&self, skill_id: &str) -> Result<()> {
        let all = self.list_skills();
        let Some(target) = all.iter().find(|s| s.id == skill_id) else {
            return Ok(());
        };
        if target.built_in {
            return Err(anyhow!(
                "Built-in starter skills cannot be deleted (disable them instead)."
            ));
        }
        let remaining: Vec<AgentSkill> = all.into_iter().filter(|s| s.id != skill_id).collect();
        self.write_all(&remaining)
    }

    pub fn import_skill_markdown(
        &self,
        raw_markdown: &str,
        source_path: Option<String>,
    ) -> Result<AgentSkill> {
        let parsed = parse_skill_markdown(raw_markdown, source_path)?;
        self.save_skill(parsed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn parses_skill_md_frontmatter_and_persists_skills() {
        let dir = tempdir().unwrap();
        let store = SkillStore::new(Some(dir.path().to_path_buf()));
        let defaults = store.list_skills();
        assert_eq!(defaults.len(), 4);
        assert!(defaults.iter().any(|s| s.id == "skill-web-research" && s.enabled));

        let md = r#"---
name: Rust Performance Auditor
description: Checks allocations and async contention in Rust crates
category: coding
---
Always inspect hot loops for unnecessary `.clone()` calls and blocking I/O on async executors.
"#;
        let imported = store.import_skill_markdown(md, Some("/tmp/SKILL.md".into())).unwrap();
        assert_eq!(imported.name, "Rust Performance Auditor");
        assert_eq!(imported.category, "coding");
        assert!(imported.instructions.contains(".clone()"));

        assert!(store.delete_skill("skill-web-research").is_err());
        store.delete_skill(&imported.id).unwrap();
        assert_eq!(store.list_skills().len(), 4);
    }
}
