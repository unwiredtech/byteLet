//! `bytelet hook <state>`: called by Claude Code hooks. Reads the hook JSON from stdin and
//! records what that session is doing in ~/.bytelet/sessions/<session_id>.json.
//! Must never print to stdout (UserPromptSubmit output would be added to the prompt).

use serde_json::{json, Value};
use std::fs;
use std::io;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

pub const STATES: [&str; 5] = ["idle", "working", "waiting", "done", "end"];

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn sanitize(s: &str) -> String {
    let clean: String = s
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(128)
        .collect();
    if clean.is_empty() {
        "default".into()
    } else {
        clean
    }
}

pub fn run(state: &str, stdin: &str, home: &Path) -> io::Result<()> {
    if !STATES.contains(&state) {
        return Ok(()); // unknown state: ignore quietly, never break Claude Code
    }
    let input: Value = serde_json::from_str(stdin).unwrap_or(Value::Null);
    let text = |k: &str| {
        input
            .get(k)
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string()
    };
    let sid = sanitize(&text("session_id"));
    let dir = home.join(".bytelet").join("sessions");
    fs::create_dir_all(&dir)?;
    let file = dir.join(format!("{sid}.json"));

    if state == "end" {
        let _ = fs::remove_file(&file);
        return Ok(());
    }

    let t = now();
    let prev: Value = fs::read_to_string(&file)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(Value::Null);
    let since = if prev.get("state").and_then(Value::as_str) == Some(state) {
        prev.get("since").and_then(Value::as_u64).unwrap_or(t)
    } else {
        t
    };
    let tool: String = text("tool_name")
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || "_.-".contains(*c))
        .take(64)
        .collect();
    let record =
        json!({ "state": state, "since": since, "tool": tool, "cwd": text("cwd"), "updated": t });

    let tmp = dir.join(format!("{sid}.json.tmp"));
    fs::write(&tmp, record.to_string())?;
    fs::rename(&tmp, &file)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_then_end_deletes() {
        let home = tempfile::tempdir().unwrap();
        run(
            "working",
            r#"{"session_id":"abc","tool_name":"Bash","cwd":"/p"}"#,
            home.path(),
        )
        .unwrap();
        let f = home.path().join(".bytelet/sessions/abc.json");
        let v: Value = serde_json::from_str(&fs::read_to_string(&f).unwrap()).unwrap();
        assert_eq!(v["state"], "working");
        assert_eq!(v["tool"], "Bash");
        assert_eq!(v["cwd"], "/p");
        run("end", r#"{"session_id":"abc"}"#, home.path()).unwrap();
        assert!(!f.exists());
    }

    #[test]
    fn session_id_is_sanitized() {
        let home = tempfile::tempdir().unwrap();
        run("idle", r#"{"session_id":"../../x"}"#, home.path()).unwrap();
        assert!(home.path().join(".bytelet/sessions/x.json").exists());
    }

    #[test]
    fn garbage_stdin_still_records_default() {
        let home = tempfile::tempdir().unwrap();
        run("done", "not json", home.path()).unwrap();
        assert!(home.path().join(".bytelet/sessions/default.json").exists());
    }

    #[test]
    fn since_kept_while_state_unchanged() {
        let home = tempfile::tempdir().unwrap();
        let f = home.path().join(".bytelet/sessions/s.json");
        fs::create_dir_all(f.parent().unwrap()).unwrap();
        fs::write(&f, r#"{"state":"working","since":5}"#).unwrap();
        run("working", r#"{"session_id":"s"}"#, home.path()).unwrap();
        let v: Value = serde_json::from_str(&fs::read_to_string(&f).unwrap()).unwrap();
        assert_eq!(v["since"], 5);
    }
}
