//! `md-codegen` — repo code generators (invoked through `make`).
//!
//! - `tokens` (default): reads `contracts/tokens.json` and writes
//!   `apps/android/generated/Tokens.kt`,
//!   `packages/ui/src/tokens.generated.css`, plus
//!   `apps/mobile/src/theme/tokens.generated.ts`.
//! - `corpus [vault-dir]`: samples Markdown notes from a real vault into the
//!   gitignored UI test corpus fixture.

use std::env;
use std::error::Error;
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::Value;

type Result<T> = std::result::Result<T, Box<dyn Error>>;

const MAX_CORPUS_FILES: usize = 120;
const MAX_CORPUS_CHARS: usize = 2500;
const MAX_CORPUS_BYTES: u64 = 200_000;

fn root() -> Result<PathBuf> {
    Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .canonicalize()?)
}

fn write(path: &Path, content: &str) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(path, content)?;
    println!("generated {}", path.display());
    Ok(())
}

fn capitalize(value: &str) -> String {
    let mut chars = value.chars();
    match chars.next() {
        Some(first) => first.to_ascii_uppercase().to_string() + chars.as_str(),
        None => String::new(),
    }
}

struct TokenEntry {
    kotlin_name: String,
    css_name: String,
    value: String,
}

fn kebab(camel: &str) -> String {
    let mut out = String::with_capacity(camel.len());
    let mut previous: Option<char> = None;
    for ch in camel.chars() {
        if ch.is_ascii_uppercase() {
            if previous.is_some_and(|prev| prev.is_ascii_lowercase() || prev.is_ascii_digit()) {
                out.push('-');
            }
            out.push(ch.to_ascii_lowercase());
        } else {
            out.push(ch);
        }
        previous = Some(ch);
    }
    out
}

fn syntax_css_name(name: &str) -> String {
    match name {
        "keyword" => "hl-kw".to_string(),
        "string" => "hl-str".to_string(),
        "number" => "hl-num".to_string(),
        "comment" => "hl-com".to_string(),
        "function" => "hl-fn".to_string(),
        "type" => "hl-type".to_string(),
        other => format!("hl-{}", kebab(other)),
    }
}

/// Flatten one theme object, preserving JSON order. Regular keys become
/// PascalCase Kotlin names and kebab-case CSS variables; the nested
/// `syntax` object becomes `Syntax<Name>` / `--hl-*`.
fn token_entries(theme: &Value) -> Vec<TokenEntry> {
    let mut entries = Vec::new();
    if let Some(object) = theme.as_object() {
        for (key, value) in object {
            if let Some(text) = value.as_str() {
                entries.push(TokenEntry {
                    kotlin_name: capitalize(key),
                    css_name: kebab(key),
                    value: text.to_string(),
                });
            } else if key == "syntax"
                && let Some(syntax) = value.as_object()
            {
                for (name, text) in syntax {
                    if let Some(text) = text.as_str() {
                        entries.push(TokenEntry {
                            kotlin_name: format!("Syntax{}", capitalize(name)),
                            css_name: syntax_css_name(name),
                            value: text.to_string(),
                        });
                    }
                }
            }
        }
    }
    entries
}

/// Parse `oklch(L C H[/ A])` into sRGB bytes plus alpha, gamut-clipping
/// out-of-range linear values, matching the former JS generator.
fn oklch_to_srgba(value: &str) -> Option<(u8, u8, u8, u8)> {
    let inner = value.trim().strip_prefix("oklch(")?.strip_suffix(')')?;
    let (main, alpha) = match inner.split_once('/') {
        Some((main, alpha)) => (main, Some(alpha.trim())),
        None => (inner, None),
    };
    let mut parts = main.split_whitespace();
    let lightness: f64 = parts.next()?.parse().ok()?;
    let chroma: f64 = parts.next()?.parse().ok()?;
    let hue: f64 = parts.next()?.trim_end_matches("deg").parse().ok()?;
    if parts.next().is_some() {
        return None;
    }

    let alpha = match alpha {
        Some(text) if text.ends_with('%') => {
            text.trim_end_matches('%').parse::<f64>().ok()? / 100.0
        }
        Some(text) => text.parse().ok()?,
        None => 1.0,
    };

    let a = chroma * hue.to_radians().cos();
    let b = chroma * hue.to_radians().sin();
    let l1 = lightness + 0.396_337_777_4 * a + 0.215_803_757_3 * b;
    let l2 = lightness - 0.105_561_345_8 * a - 0.063_854_172_8 * b;
    let l3 = lightness - 0.089_484_177_5 * a - 1.291_485_548 * b;
    let linear = [l1.powi(3), l2.powi(3), l3.powi(3)];
    let matrix = [
        [4.076_741_662_1, -3.307_711_591_3, 0.230_969_929_2],
        [-1.268_438_004_6, 2.609_757_401_1, -0.341_319_396_5],
        [-0.004_196_086_3, -0.703_418_614_7, 1.707_614_701],
    ];
    let srgb = matrix.map(|row| {
        linear
            .iter()
            .zip(row)
            .fold(0.0, |sum, (channel, coeff)| sum + coeff * channel)
    });
    let byte = |channel: f64| {
        let channel = if channel <= 0.003_130_8 {
            12.92 * channel
        } else {
            1.055 * channel.powf(1.0 / 2.4) - 0.055
        };
        (channel.clamp(0.0, 1.0) * 255.0).round() as u8
    };

    Some((
        byte(srgb[0]),
        byte(srgb[1]),
        byte(srgb[2]),
        (alpha.clamp(0.0, 1.0) * 255.0).round() as u8,
    ))
}

fn android_tokens(tokens: &Value) -> Result<String> {
    let mut out = String::from(
        "// GENERATED by tools/md-codegen — do not edit.\n\
         package com.clickca.md.theme\n\n\
         import androidx.compose.ui.graphics.Color\n\n\
         object MdTokens {\n",
    );
    for (theme_key, theme_label) in [("dark", "Dark"), ("light", "Light")] {
        for entry in token_entries(&tokens[theme_key]) {
            let TokenEntry {
                kotlin_name, value, ..
            } = entry;
            let Some((r, g, b, a)) = oklch_to_srgba(&value) else {
                return Err(format!("bad oklch token {theme_key}.{kotlin_name}: {value:?}").into());
            };
            out.push_str(&format!(
                "    val {kotlin_name}{theme_label} = Color(0x{a:02X}{r:02X}{g:02X}{b:02X})\n"
            ));
        }
    }
    out.push_str("}\n");
    Ok(out)
}

fn css_tokens(tokens: &Value) -> Result<String> {
    let radius = tokens["radius"]
        .as_str()
        .ok_or("contracts/tokens.json: radius must be a string")?;

    let mut out = String::from(
        "/* @@generated by tools/md-codegen — do not edit. Source: contracts/tokens.json */\n",
    );
    out.push_str(":root {\n  color-scheme: dark;\n");
    out.push_str(&format!("  --radius: {radius};\n"));
    for entry in token_entries(&tokens["dark"]) {
        out.push_str(&format!("  --{}: {};\n", entry.css_name, entry.value));
    }
    out.push_str("}\n\n.light {\n  color-scheme: light;\n");
    for entry in token_entries(&tokens["light"]) {
        out.push_str(&format!("  --{}: {};\n", entry.css_name, entry.value));
    }
    out.push_str("}\n");
    Ok(out)
}

/// Format an OKLCH value as a CSS colour string React Native accepts:
/// `#rrggbb`, or `#rrggbbaa` when the token carries alpha. React Native
/// styles do not take `oklch(...)`, so this reuses the same sRGB
/// conversion as the Kotlin emitter.
fn css_color(value: &str) -> Option<String> {
    let (r, g, b, a) = oklch_to_srgba(value)?;
    if a == 255 {
        Some(format!("#{r:02x}{g:02x}{b:02x}"))
    } else {
        Some(format!("#{r:02x}{g:02x}{b:02x}{a:02x}"))
    }
}

fn ts_key(name: &str) -> String {
    let valid = matches!(
        name.chars().next(),
        Some(ch) if ch.is_ascii_alphabetic() || ch == '_' || ch == '$'
    ) && name
        .chars()
        .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '$');
    if valid {
        name.to_string()
    } else {
        format!("{name:?}")
    }
}

fn mobile_tokens(tokens: &Value) -> Result<String> {
    let mut out = String::from(
        "// @@generated by tools/md-codegen — do not edit. Source: contracts/tokens.json\n",
    );
    for theme_key in ["dark", "light"] {
        out.push_str(&format!("export const {theme_key} = {{\n"));
        for entry in token_entries(&tokens[theme_key]) {
            let color = css_color(&entry.value).ok_or_else(|| {
                format!(
                    "bad oklch token {theme_key}.{}: {:?}",
                    entry.css_name, entry.value
                )
            })?;
            out.push_str(&format!("  {}: \"{color}\",\n", ts_key(&entry.css_name)));
        }
        out.push_str("} as const;\n\n");
    }
    out.push_str("export type TokenName = keyof typeof dark;\n");
    out.push_str("export type ColorScheme = \"light\" | \"dark\";\n");
    out.push_str("export const tokens = { dark, light } as const;\n");
    Ok(out)
}

fn generate_tokens(root: &Path) -> Result<()> {
    let source = root.join("contracts/tokens.json");
    let tokens: Value = serde_json::from_str(&fs::read_to_string(&source)?)
        .map_err(|error| format!("{}: {error}", source.display()))?;
    write(
        &root.join("apps/android/generated/Tokens.kt"),
        &android_tokens(&tokens)?,
    )?;
    write(
        &root.join("packages/ui/src/tokens.generated.css"),
        &css_tokens(&tokens)?,
    )?;
    write(
        &root.join("apps/mobile/src/theme/tokens.generated.ts"),
        &mobile_tokens(&tokens)?,
    )
}

fn collect_corpus_files(dir: &Path, out: &mut Vec<PathBuf>) -> Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        let file_type = entry.file_type()?;
        if file_type.is_dir() {
            let name = entry.file_name();
            if !matches!(
                name.to_str(),
                Some(".obsidian" | ".trash" | "node_modules" | ".git")
            ) {
                collect_corpus_files(&path, out)?;
            }
        } else if file_type.is_file()
            && path.extension().is_some_and(|ext| ext == "md")
            && entry.metadata()?.len() < MAX_CORPUS_BYTES
        {
            out.push(path);
        }
    }
    Ok(())
}

fn corpus_excerpt(content: &str) -> String {
    if content.chars().count() <= MAX_CORPUS_CHARS {
        return content.to_string();
    }
    let excerpt: String = content.chars().take(MAX_CORPUS_CHARS).collect();
    match excerpt.rfind('\n') {
        Some(index) => excerpt[..=index].to_string(),
        None => excerpt,
    }
}

fn generate_corpus(root: &Path, vault: Option<&str>) -> Result<()> {
    let vault = match vault {
        Some(path) => PathBuf::from(path),
        None => {
            let home =
                env::var_os("HOME").ok_or("HOME is not set; pass a vault directory explicitly")?;
            PathBuf::from(home).join("Desktop/obsidian-vault")
        }
    };

    let mut files = Vec::new();
    collect_corpus_files(&vault, &mut files)?;
    files.sort();

    let step = (files.len() / MAX_CORPUS_FILES).max(1);
    let picked: Vec<PathBuf> = files
        .iter()
        .enumerate()
        .filter(|(index, _)| index % step == 0)
        .take(MAX_CORPUS_FILES)
        .map(|(_, path)| path.clone())
        .collect();

    let mut entries = Vec::with_capacity(picked.len());
    for path in &picked {
        let bytes = fs::read(path)?;
        let content = corpus_excerpt(&String::from_utf8_lossy(&bytes));
        let name = path
            .strip_prefix(&vault)
            .unwrap_or(path)
            .to_string_lossy()
            .replace('\\', "/");
        entries.push(serde_json::json!({ "name": name, "content": content }).to_string());
    }

    let out_path = root.join("packages/ui/src/components/quire/vaultCorpus.generated.ts");
    let body = format!(
        "// AUTO-GENERATED by md-codegen corpus — do not edit.\n\
         // Sampled from {}: {} of {} files.\n\
         export const corpus = [\n{},\n] as const;\n",
        vault.display(),
        entries.len(),
        files.len(),
        entries.join(",\n")
    );
    write(&out_path, &body)
}

fn main() -> Result<()> {
    let args: Vec<String> = env::args().skip(1).collect();
    let root = root()?;
    match args.first().map(String::as_str) {
        None | Some("tokens") => generate_tokens(&root),
        Some("corpus") => generate_corpus(&root, args.get(1).map(String::as_str)),
        Some(other) => Err(format!("unknown md-codegen command: {other}").into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn oklch_conversion_matches_known_palette_values() {
        assert_eq!(oklch_to_srgba("oklch(0.175 0 0)"), Some((16, 16, 16, 255)));
        assert_eq!(
            oklch_to_srgba("oklch(0.75 0.14 250 / 55%)"),
            Some((99, 179, 255, 140))
        );
    }

    #[test]
    fn css_color_strings_use_hex_and_preserve_alpha() {
        assert_eq!(css_color("oklch(0.175 0 0)"), Some("#101010".to_string()));
        assert_eq!(
            css_color("oklch(0.75 0.14 250 / 55%)"),
            Some("#63b3ff8c".to_string())
        );
        assert_eq!(css_color("not-a-color"), None);
    }

    #[test]
    fn mobile_tokens_emit_kebab_hex_objects_for_both_schemes() {
        let tokens = serde_json::json!({
            "dark": {
                "background": "oklch(0.175 0 0)",
                "mutedForeground": "oklch(0.61 0 0)",
                "syntax": { "keyword": "oklch(0.8 0.13 290)" }
            },
            "light": {
                "background": "oklch(1 0 0)",
                "mutedForeground": "oklch(0.5 0 0)"
            }
        });
        let out = mobile_tokens(&tokens).unwrap();
        assert!(out.starts_with("// @@generated"));
        assert!(out.contains("export const dark = {"));
        assert!(out.contains("export const light = {"));
        assert!(out.contains(r##"  background: "#101010","##));
        assert!(out.contains(r##"  "muted-foreground": "#838383","##));
        assert!(out.contains(r##"  "hl-kw": "#"##));
        assert!(out.contains(r##"  background: "#ffffff","##));
        assert!(out.contains("export const tokens = { dark, light } as const;"));
        assert!(!out.contains("oklch("));
    }

    #[test]
    fn mobile_tokens_reject_bad_oklch() {
        let tokens = serde_json::json!({
            "dark": { "background": "blue" },
            "light": { "background": "oklch(1 0 0)" }
        });
        assert!(mobile_tokens(&tokens).is_err());
    }

    #[test]
    fn css_names_use_kebab_and_highlight_aliases() {
        assert_eq!(
            kebab("sidebarPrimaryForeground"),
            "sidebar-primary-foreground"
        );
        assert_eq!(syntax_css_name("keyword"), "hl-kw");
        assert_eq!(syntax_css_name("function"), "hl-fn");
    }
}
