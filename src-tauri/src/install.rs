//! Adds/removes Codepet's hooks in ~/.claude/settings.json, leaving the user's own hooks alone.

use serde_json::{json, Map, Value};

/// (hook event, matcher, codepet state). Mirrors the event → state table in the design.
pub const HOOKS: [(&str, Option<&str>, &str); 7] = [
    ("SessionStart", None, "idle"),
    ("UserPromptSubmit", None, "working"),
    ("PreToolUse", Some("*"), "working"),
    ("PostToolUse", Some("*"), "working"),
    ("Notification", Some("permission_prompt"), "waiting"),
    ("Stop", None, "done"),
    ("SessionEnd", None, "end"),
];

const MARK: &str = "codepet-hook";

fn is_ours(group: &Value) -> bool {
    group
        .get("hooks")
        .and_then(Value::as_array)
        .map_or(false, |hs| {
            hs.iter().any(|h| {
                h.get("command")
                    .and_then(Value::as_str)
                    .map_or(false, |c| c.contains(MARK))
            })
        })
}

/// The command Claude Code runs. Forward slashes work in both bash and cmd on Windows.
/// The trailing `# codepet-hook` comment marks it as ours.
pub fn command(exe: &str, state: &str) -> String {
    format!("\"{}\" hook {} # {}", exe.replace('\\', "/"), state, MARK)
}

fn parse(settings: Option<&str>) -> Result<Map<String, Value>, String> {
    match settings.map(str::trim) {
        None | Some("") => Ok(Map::new()),
        Some(s) => match serde_json::from_str::<Value>(s) {
            Ok(Value::Object(m)) => Ok(m),
            Ok(_) => Err("settings.json is not a JSON object".into()),
            Err(e) => Err(format!("settings.json is not valid JSON: {e}")),
        },
    }
}

fn strip_ours(root: &mut Map<String, Value>) {
    if let Some(Value::Object(hooks)) = root.get_mut("hooks") {
        for groups in hooks.values_mut() {
            if let Value::Array(arr) = groups {
                arr.retain(|g| !is_ours(g));
            }
        }
        hooks.retain(|_, v| v.as_array().map_or(true, |a| !a.is_empty()));
    }
    if root
        .get("hooks")
        .and_then(Value::as_object)
        .map_or(false, Map::is_empty)
    {
        root.remove("hooks");
    }
}

pub fn merge(settings: Option<&str>, exe: &str) -> Result<String, String> {
    let mut root = parse(settings)?;
    strip_ours(&mut root);
    let hooks = root.entry("hooks").or_insert_with(|| json!({}));
    let hooks = hooks
        .as_object_mut()
        .ok_or("settings.json \"hooks\" is not an object")?;
    for (event, matcher, state) in HOOKS {
        let mut group = json!({ "hooks": [{ "type": "command", "command": command(exe, state), "timeout": 5 }] });
        if let Some(m) = matcher {
            group["matcher"] = json!(m);
        }
        let list = hooks.entry(event).or_insert_with(|| json!([]));
        list.as_array_mut()
            .ok_or(format!("settings.json hooks.{event} is not a list"))?
            .push(group);
    }
    serde_json::to_string_pretty(&Value::Object(root)).map_err(|e| e.to_string())
}

pub fn remove(settings: &str) -> Result<String, String> {
    let mut root = parse(Some(settings))?;
    strip_ours(&mut root);
    serde_json::to_string_pretty(&Value::Object(root)).map_err(|e| e.to_string())
}

/// Our hooks are present and every one runs this exact executable.
pub fn is_installed(settings: Option<&str>, exe: &str) -> bool {
    let Ok(root) = parse(settings) else {
        return false;
    };
    let Some(hooks) = root.get("hooks").and_then(Value::as_object) else {
        return false;
    };
    let want = format!("\"{}\" hook ", exe.replace('\\', "/"));
    let ours: Vec<String> = hooks
        .values()
        .filter_map(Value::as_array)
        .flatten()
        .filter(|g| is_ours(g))
        .filter_map(|g| g["hooks"].as_array().cloned())
        .flatten()
        .filter_map(|h| h["command"].as_str().map(str::to_string))
        .filter(|c| c.contains(MARK))
        .collect();
    !ours.is_empty() && ours.iter().all(|c| c.starts_with(&want))
}

#[cfg(test)]
mod tests {
    use super::*;
    const EXE: &str = "/Apps/Codepet.app/Contents/MacOS/codepet";

    fn v(s: &str) -> Value {
        serde_json::from_str(s).unwrap()
    }

    #[test]
    fn merge_into_nothing_creates_all_hooks() {
        let out = v(&merge(None, EXE).unwrap());
        assert_eq!(out["hooks"].as_object().unwrap().len(), 7);
        assert_eq!(
            out["hooks"]["Notification"][0]["matcher"],
            "permission_prompt"
        );
        assert!(out["hooks"]["Stop"][0]["hooks"][0]["command"]
            .as_str()
            .unwrap()
            .ends_with("hook done # codepet-hook"));
    }

    #[test]
    fn merge_keeps_user_hooks_and_statusline() {
        let user = r#"{"statusLine":{"type":"command","command":"x"},"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"lint.sh"}]}]}}"#;
        let out = v(&merge(Some(user), EXE).unwrap());
        assert_eq!(out["statusLine"]["command"], "x");
        let pre = out["hooks"]["PreToolUse"].as_array().unwrap();
        assert_eq!(pre.len(), 2);
        assert_eq!(pre[0]["hooks"][0]["command"], "lint.sh");
    }

    #[test]
    fn re_merge_does_not_duplicate() {
        let once = merge(None, EXE).unwrap();
        let twice = v(&merge(Some(&once), EXE).unwrap());
        assert_eq!(twice["hooks"]["Stop"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn malformed_settings_is_an_error() {
        assert!(merge(Some("{oops"), EXE).is_err());
        assert!(merge(Some("[]"), EXE).is_err());
    }

    #[test]
    fn remove_leaves_user_hooks() {
        let user = r#"{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"notify.sh"}]}]}}"#;
        let merged = merge(Some(user), EXE).unwrap();
        assert!(is_installed(Some(&merged), EXE));
        let out = v(&remove(&merged).unwrap());
        assert_eq!(out["hooks"].as_object().unwrap().len(), 1);
        assert_eq!(out["hooks"]["Stop"][0]["hooks"][0]["command"], "notify.sh");
        assert!(!is_installed(Some(&out.to_string()), EXE));
    }

    #[test]
    fn windows_paths_use_forward_slashes() {
        assert_eq!(
            command(r"C:\Program Files\Codepet\codepet.exe", "idle"),
            "\"C:/Program Files/Codepet/codepet.exe\" hook idle # codepet-hook"
        );
    }

    #[test]
    fn hooks_pointing_at_another_copy_need_reinstall() {
        let merged = merge(None, "/old/target/debug/codepet").unwrap();
        assert!(is_installed(Some(&merged), "/old/target/debug/codepet"));
        assert!(!is_installed(Some(&merged), EXE));
        let fixed = merge(Some(&merged), EXE).unwrap();
        assert!(is_installed(Some(&fixed), EXE));
        assert!(!fixed.contains("/old/target"));
    }
}
