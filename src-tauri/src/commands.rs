//! Tauri commands: the only way the UI touches files, git and the claude CLI.

use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime};

pub fn home() -> PathBuf {
    dirs::home_dir().expect("no home directory")
}
pub fn data_dir() -> PathBuf {
    home().join(".codepet")
}
fn gen_dir() -> PathBuf {
    data_dir().join("gen")
}

fn write_atomic(path: &Path, text: &str) -> Result<(), String> {
    if let Some(p) = path.parent() {
        fs::create_dir_all(p).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

#[cfg(windows)]
fn no_window(cmd: &mut Command) -> &mut Command {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x0800_0000) // CREATE_NO_WINDOW
}
#[cfg(not(windows))]
fn no_window(cmd: &mut Command) -> &mut Command {
    cmd
}

// ---------- paths shared with the UI ----------

#[tauri::command]
pub fn paths() -> HashMap<&'static str, String> {
    let mut m = HashMap::new();
    m.insert("data", data_dir().to_string_lossy().into_owned());
    m.insert("gen", gen_dir().to_string_lossy().into_owned());
    m
}

// ---------- transcripts ----------

const MAX_READ: u64 = 8 * 1024 * 1024;
const FRESH_SECS: u64 = 48 * 3600;

fn offsets_path() -> PathBuf {
    data_dir().join("offsets.json")
}
fn load_offsets() -> HashMap<String, u64> {
    fs::read_to_string(offsets_path())
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn jsonl_files(dir: &Path, out: &mut Vec<PathBuf>, depth: u8) {
    if depth > 4 {
        return;
    }
    if let Ok(rd) = fs::read_dir(dir) {
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                jsonl_files(&p, out, depth + 1);
            } else if p.extension().map_or(false, |x| x == "jsonl") {
                out.push(p);
            }
        }
    }
}

/// New text appended to each Claude Code transcript since the saved offset: (path, start offset, text).
/// Files we've never seen and that haven't changed in 48 h are skipped (old history doesn't count).
#[tauri::command]
pub fn read_new_transcript_text() -> Vec<(String, u64, String)> {
    let offsets = load_offsets();
    let mut files = Vec::new();
    jsonl_files(&home().join(".claude").join("projects"), &mut files, 0);
    let mut out = Vec::new();
    for p in files {
        let key = p.to_string_lossy().into_owned();
        let Ok(meta) = fs::metadata(&p) else { continue };
        let len = meta.len();
        let start = match offsets.get(&key) {
            Some(&o) if o <= len => o,
            Some(_) => 0, // file was truncated/replaced: start over
            None => {
                let age = meta
                    .modified()
                    .ok()
                    .and_then(|m| SystemTime::now().duration_since(m).ok())
                    .map_or(0, |d| d.as_secs());
                if age > FRESH_SECS {
                    len
                } else {
                    0
                }
            }
        };
        if start >= len {
            continue;
        }
        let Ok(mut f) = fs::File::open(&p) else {
            continue;
        };
        if f.seek(SeekFrom::Start(start)).is_err() {
            continue;
        }
        let mut buf = Vec::new();
        if f.take(MAX_READ).read_to_end(&mut buf).is_err() {
            continue;
        }
        // Hand over whole lines only, so a multi-byte character is never split.
        match buf.iter().rposition(|&b| b == b'\n') {
            Some(i) => buf.truncate(i + 1),
            None => continue,
        }
        out.push((key, start, String::from_utf8_lossy(&buf).into_owned()));
    }
    out
}

/// The UI reports how many bytes of each file it fully processed.
#[tauri::command]
pub fn ack_offsets(acks: Vec<(String, u64)>) -> Result<(), String> {
    let mut o = load_offsets();
    for (k, v) in acks {
        o.insert(k, v);
    }
    write_atomic(
        &offsets_path(),
        &serde_json::to_string(&o).map_err(|e| e.to_string())?,
    )
}

// ---------- live sessions ----------

#[tauri::command]
pub fn read_sessions() -> Vec<Value> {
    let dir = data_dir().join("sessions");
    let Ok(rd) = fs::read_dir(dir) else {
        return vec![];
    };
    rd.flatten()
        .filter(|e| e.path().extension().map_or(false, |x| x == "json"))
        .filter_map(|e| fs::read_to_string(e.path()).ok())
        .filter_map(|s| serde_json::from_str(&s).ok())
        .collect()
}

// ---------- git ----------

fn git(repo: &str, args: &[String]) -> Option<String> {
    let mut cmd = Command::new("git");
    cmd.arg("-C")
        .arg(repo)
        .args(args)
        .stdin(Stdio::null())
        .stderr(Stdio::null());
    let out = no_window(&mut cmd).output().ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

#[tauri::command]
pub fn git_email() -> String {
    let mut cmd = Command::new("git");
    cmd.args(["config", "--global", "user.email"])
        .stdin(Stdio::null())
        .stderr(Stdio::null());
    no_window(&mut cmd)
        .output()
        .ok()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default()
}

/// (log output, tag output) for each folder that is a git repo; others are skipped.
#[tauri::command]
pub async fn git_activity(
    repos: Vec<String>,
    log_args: Vec<String>,
    tag_args: Vec<String>,
) -> Vec<(String, String)> {
    let mut seen = std::collections::HashSet::new();
    repos
        .into_iter()
        .filter(|r| Path::new(r).is_dir())
        .filter_map(|r| {
            let top = git(&r, &["rev-parse".into(), "--show-toplevel".into()])?
                .trim()
                .to_string();
            if !seen.insert(top.clone()) {
                return None; // two folders inside the same repo
            }
            Some((
                git(&top, &log_args).unwrap_or_default(),
                git(&top, &tag_args).unwrap_or_default(),
            ))
        })
        .collect()
}

// ---------- claude ----------

/// Runs `claude -p` with the prompt on stdin, in ~/.codepet/gen (so its tokens are excluded from XP).
#[tauri::command]
pub async fn run_claude(prompt: String) -> Result<String, String> {
    let dir = gen_dir();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut cmd = if cfg!(windows) {
        let mut c = Command::new("cmd");
        c.args(["/C", "claude", "-p", "--output-format", "text"]);
        c
    } else {
        let mut c = Command::new("claude");
        c.args(["-p", "--output-format", "text"]);
        c
    };
    cmd.current_dir(&dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = no_window(&mut cmd)
        .spawn()
        .map_err(|e| format!("claude not found: {e}"))?;
    child
        .stdin
        .take()
        .ok_or("no stdin")?
        .write_all(prompt.as_bytes())
        .map_err(|e| e.to_string())?;

    let mut stdout = child.stdout.take().ok_or("no stdout")?;
    let reader = std::thread::spawn(move || {
        let mut s = String::new();
        let _ = stdout.read_to_string(&mut s);
        s
    });
    let started = Instant::now();
    loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(status) => {
                let out = reader.join().unwrap_or_default();
                return if status.success() {
                    Ok(out)
                } else {
                    Err(format!("claude exited with {status}"))
                };
            }
            None if started.elapsed() > Duration::from_secs(180) => {
                let _ = child.kill();
                return Err("claude timed out".into());
            }
            None => std::thread::sleep(Duration::from_millis(200)),
        }
    }
}

// ---------- state & pets ----------

#[tauri::command]
pub fn load_state() -> Option<String> {
    fs::read_to_string(data_dir().join("state.json")).ok()
}
#[tauri::command]
pub fn save_state(json: String) -> Result<(), String> {
    write_atomic(&data_dir().join("state.json"), &json)
}

const BUILTIN_BYTELET: &str = include_str!("../../pets/bytelet/pet.json");

/// (id, pet.json text). The built-in Bytelet is always listed unless the user saved their own copy.
#[tauri::command]
pub fn list_pets() -> Vec<(String, String)> {
    let mut out = Vec::new();
    if let Ok(rd) = fs::read_dir(data_dir().join("pets")) {
        for e in rd.flatten() {
            let id = e.file_name().to_string_lossy().into_owned();
            if let Ok(t) = fs::read_to_string(e.path().join("pet.json")) {
                out.push((id, t));
            }
        }
    }
    if !out.iter().any(|(id, _)| id == "bytelet") {
        out.push(("bytelet".into(), BUILTIN_BYTELET.into()));
    }
    out.sort();
    out
}

#[tauri::command]
pub fn save_pet(id: String, json: String) -> Result<(), String> {
    let id = crate::hook::sanitize(&id);
    write_atomic(&data_dir().join("pets").join(id).join("pet.json"), &json)
}

// ---------- click-through ----------

/// The pet's box inside the window, in logical pixels, reported by the UI every frame it moves.
pub struct PetRect(pub Mutex<(f64, f64, f64, f64)>);

#[tauri::command]
pub fn set_pet_rect(state: tauri::State<'_, PetRect>, x: f64, y: f64, w: f64, h: f64) {
    if let Ok(mut r) = state.0.lock() {
        *r = (x, y, w, h);
    }
}

// ---------- Claude Code hooks ----------

#[tauri::command]
pub fn hooks_installed() -> bool {
    crate::install::is_installed(fs::read_to_string(settings_path()).ok().as_deref())
}

pub fn settings_path() -> PathBuf {
    home().join(".claude").join("settings.json")
}

pub fn install_hooks() -> Result<(), String> {
    let path = settings_path();
    let current = fs::read_to_string(&path).ok();
    let exe = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .to_string_lossy()
        .into_owned();
    let merged = crate::install::merge(current.as_deref(), &exe)?;
    if let Some(c) = &current {
        write_atomic(&path.with_file_name("settings.json.codepet-backup"), c)?;
    }
    write_atomic(&path, &merged)
}

pub fn uninstall_hooks() -> Result<(), String> {
    let path = settings_path();
    let Ok(current) = fs::read_to_string(&path) else {
        return Ok(());
    };
    let cleaned = crate::install::remove(&current)?;
    write_atomic(
        &path.with_file_name("settings.json.codepet-backup"),
        &current,
    )?;
    write_atomic(&path, &cleaned)
}

#[tauri::command]
pub fn connect_claude_code() -> Result<(), String> {
    install_hooks()
}
