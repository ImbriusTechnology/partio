//! Printing labels and other PDFs.
//!
//! On macOS and Linux, PDFs can go straight to a printer through CUPS, the printing system both use
//! (`lpstat`, `lpoptions` and `lpr`). Windows has no such route yet: there, and whenever no printer is
//! chosen, the PDF is opened in the system's PDF viewer to print from there.

use serde::Serialize;
use std::path::PathBuf;
use tauri_plugin_opener::OpenerExt;

#[derive(Serialize)]
pub struct Printer {
    name: String,
    description: String,
    is_default: bool,
}

/// Write a PDF to a temporary folder (with a name that's safe on every system) and return its path.
fn temp_pdf(file_name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    let dir = std::env::temp_dir().join("partio-print");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut safe: String = file_name
        .chars()
        .map(|c| if c.is_alphanumeric() || "-_. ".contains(c) { c } else { '_' })
        .collect();
    if !safe.to_lowercase().ends_with(".pdf") {
        safe.push_str(".pdf");
    }
    let path = dir.join(safe);
    std::fs::write(&path, bytes).map_err(|e| format!("Couldn't write the PDF: {e}"))?;
    Ok(path)
}

/// Open a PDF in the system's PDF viewer. Returns the temporary file's path.
#[tauri::command]
pub fn open_pdf(app: tauri::AppHandle, file_name: String, bytes: Vec<u8>) -> Result<String, String> {
    let path = temp_pdf(&file_name, &bytes)?.display().to_string();
    app.opener()
        .open_path(path.clone(), None::<&str>)
        .map_err(|e| format!("Couldn't open the PDF: {e}"))?;
    Ok(path)
}

/// Whether PDFs can be sent straight to a printer on this system.
#[tauri::command]
pub fn direct_printing() -> bool {
    cfg!(unix)
}

/// The printers set up on this computer: queue name, the friendly name, and which is the default.
#[tauri::command]
pub fn list_printers() -> Result<Vec<Printer>, String> {
    cups::list_printers()
}

/// The paper sizes a printer's driver offers (its PageSize or media choices), e.g. "62x29", "Custom.WIDTHxHEIGHT".
#[tauri::command]
pub fn printer_page_sizes(printer: String) -> Result<Vec<String>, String> {
    cups::page_sizes(&printer)
}

/// Send a PDF straight to a printer. `page_size` is one of the driver's PageSize choices (or Custom.WxHmm).
#[tauri::command]
pub fn print_pdf(printer: String, file_name: String, bytes: Vec<u8>, page_size: Option<String>) -> Result<(), String> {
    let path = temp_pdf(&file_name, &bytes)?;
    cups::print(&printer, &file_name, &path, page_size.as_deref())
}

#[cfg(unix)]
mod cups {
    use super::Printer;
    use std::path::Path;
    use std::process::Command;

    fn run(cmd: &str, args: &[&str]) -> Result<String, String> {
        let out = Command::new(cmd)
            .args(args)
            .output()
            .map_err(|e| format!("Couldn't run {cmd} (is CUPS installed?): {e}"))?;
        if !out.status.success() {
            let msg = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if msg.is_empty() { format!("{cmd} failed") } else { msg });
        }
        Ok(String::from_utf8_lossy(&out.stdout).to_string())
    }

    pub fn list_printers() -> Result<Vec<Printer>, String> {
        let default = run("lpstat", &["-d"]).unwrap_or_default();
        let default = default.rsplit(": ").next().unwrap_or("").trim().to_string();
        let names = run("lpstat", &["-e"]).unwrap_or_default();
        let mut printers = Vec::new();
        for name in names.lines().map(str::trim).filter(|n| !n.is_empty()) {
            // printer-info is the friendly name, e.g. "Brother QL-700"
            let info = run("lpoptions", &["-p", name])
                .ok()
                .and_then(|o| {
                    o.split("printer-info=").nth(1).map(|rest| {
                        let rest = rest.trim_start();
                        if let Some(q) = rest.strip_prefix('\'') {
                            q.split('\'').next().unwrap_or("").to_string()
                        } else {
                            rest.split(' ').next().unwrap_or("").to_string()
                        }
                    })
                })
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| name.replace('_', " "));
            printers.push(Printer { name: name.to_string(), description: info, is_default: name == default });
        }
        Ok(printers)
    }

    pub fn page_sizes(printer: &str) -> Result<Vec<String>, String> {
        let out = run("lpoptions", &["-p", printer, "-l"])?;
        let line = out.lines().find(|l| l.starts_with("PageSize/") || l.starts_with("media/")).unwrap_or("");
        Ok(line
            .split(':')
            .nth(1)
            .unwrap_or("")
            .split_whitespace()
            .map(|s| s.trim_start_matches('*').to_string())
            .collect())
    }

    pub fn print(printer: &str, title: &str, path: &Path, page_size: Option<&str>) -> Result<(), String> {
        let mut args: Vec<String> = vec!["-P".into(), printer.into(), "-T".into(), title.into()];
        if let Some(size) = page_size.filter(|s| !s.trim().is_empty()) {
            // Both: macOS otherwise also sends the queue's default "media" (a die-cut size on a QL printer),
            // and the printer stops with a paper-size error.
            args.extend(["-o".into(), format!("media={size}"), "-o".into(), format!("PageSize={size}")]);
        }
        args.push(path.display().to_string());
        let refs: Vec<&str> = args.iter().map(String::as_str).collect();
        run("lpr", &refs).map(|_| ())
    }
}

#[cfg(not(unix))]
mod cups {
    use super::Printer;
    use std::path::Path;

    pub fn list_printers() -> Result<Vec<Printer>, String> {
        Ok(Vec::new())
    }
    pub fn page_sizes(_printer: &str) -> Result<Vec<String>, String> {
        Ok(Vec::new())
    }
    pub fn print(_printer: &str, _title: &str, _path: &Path, _page_size: Option<&str>) -> Result<(), String> {
        Err("Printing straight to a printer isn't available on Windows yet. Use Open PDF and print from there.".into())
    }
}
