use std::fs;
use std::io::{Read, Write};
use std::net::{Shutdown, SocketAddr, TcpListener, TcpStream};
use std::path::Path;
use std::thread;

fn main() {
    let bind = std::env::args().nth(1).unwrap_or_else(|| "0.0.0.0:80".into());
    let upstream = std::env::args().nth(2).unwrap_or_else(|| "127.0.0.1:9119".into());
    let www = std::env::args().nth(3).unwrap_or_else(|| "/root/hermes-ui/www".into());
    let listener = TcpListener::bind(&bind).expect("bind failed");
    eprintln!("hermes-ui listening on {} -> {}, www {}", bind, upstream, www);
    for conn in listener.incoming() {
        let upstream = upstream.clone();
        let www = www.clone();
        match conn {
            Ok(stream) => { thread::spawn(move || { let _ = handle(stream, upstream, www); }); }
            Err(e) => eprintln!("accept: {}", e),
        }
    }
}

fn find_subslice(hay: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || hay.len() < needle.len() { return None; }
    hay.windows(needle.len()).position(|w| w == needle)
}

fn handle(mut client: TcpStream, upstream: String, www: String) -> std::io::Result<()> {
    let _ = client.set_nodelay(true);
    let mut buf: Vec<u8> = Vec::with_capacity(8192);
    let mut tmp = [0u8; 4096];
    let head_end;
    loop {
        let n = client.read(&mut tmp)?;
        if n == 0 { return Ok(()); }
        buf.extend_from_slice(&tmp[..n]);
        if let Some(pos) = find_subslice(&buf, b"\r\n\r\n") { head_end = pos + 4; break; }
        if buf.len() > 131072 { return Ok(()); }
    }
    let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
    let mut lines = head.split("\r\n");
    let first = lines.next().unwrap_or("");
    let mut parts = first.split_whitespace();
    let method = parts.next().unwrap_or("GET").to_string();
    let target = parts.next().unwrap_or("/").to_string();
    let path = target.split(|c| c == '?' || c == '#').next().unwrap_or("/").to_string();
    let extra = buf[head_end..].to_vec();
    if is_proxy(&path) { proxy(client, upstream, &head, &extra) }
    else { serve_static(&mut client, &method, &path, &www) }
}

fn is_proxy(path: &str) -> bool {
    path == "/login" || path.starts_with("/api/") || path.starts_with("/auth/") || path.starts_with("/webapp/")
}

fn proxy(mut client: TcpStream, upstream: String, head: &str, extra: &[u8]) -> std::io::Result<()> {
    let is_upgrade = head.to_ascii_lowercase().contains("upgrade: websocket");
    let addr: SocketAddr = match upstream.parse() { Ok(a) => a, Err(_) => return Ok(()) };
    let mut up = match TcpStream::connect(addr) {
        Ok(s) => s,
        Err(_) => { let _ = respond(&mut client, 502, "Bad Gateway", b"gateway unreachable\n", "text/plain"); return Ok(()); }
    };
    let _ = up.set_nodelay(true);
    let out = rewrite_head(head, &upstream, is_upgrade);
    up.write_all(out.as_bytes())?;
    if !extra.is_empty() { up.write_all(extra)?; }
    let mut c_read = client.try_clone()?;
    let mut u_write = up.try_clone()?;
    thread::spawn(move || {
        let _ = std::io::copy(&mut c_read, &mut u_write);
        let _ = u_write.shutdown(Shutdown::Write);
    });
    let mut u_read = up.try_clone()?;
    let _ = std::io::copy(&mut u_read, &mut client);
    let _ = client.shutdown(Shutdown::Write);
    let _ = up.shutdown(Shutdown::Both);
    Ok(())
}


fn rewrite_head(head: &str, upstream: &str, is_upgrade: bool) -> String {
    let mut out = String::new();
    let mut lines = head.split("\r\n");
    if let Some(request_line) = lines.next() { out.push_str(request_line); out.push_str("\r\n"); }
    let mut had_connection = false;
    for line in lines {
        if line.is_empty() { continue; }
        let name = line.split(':').next().unwrap_or("").trim();
        if name.eq_ignore_ascii_case("host") {
            out.push_str(&format!("Host: {}\r\n", upstream));
        } else if name.eq_ignore_ascii_case("connection") {
            had_connection = true;
            if is_upgrade { out.push_str(line); out.push_str("\r\n"); }
            else { out.push_str("Connection: close\r\n"); }
        } else { out.push_str(line); out.push_str("\r\n"); }
    }
    if !is_upgrade && !had_connection { out.push_str("Connection: close\r\n"); }
    out.push_str("\r\n");
    out
}

fn respond(client: &mut TcpStream, code: u16, reason: &str, body: &[u8], ctype: &str) -> std::io::Result<()> {
    let head = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n",
        code, reason, ctype, body.len()
    );
    client.write_all(head.as_bytes())?;
    client.write_all(body)?;
    client.flush()
}

fn serve_static(client: &mut TcpStream, method: &str, path: &str, www: &str) -> std::io::Result<()> {
    let decoded = percent_decode(path);
    if decoded.contains("..") { return respond(client, 400, "Bad Request", b"bad path\n", "text/plain"); }
    let rel = decoded.trim_start_matches('/');
    let mut file_path = Path::new(www).join(if rel.is_empty() { "index.html" } else { rel });
    if file_path.is_dir() { file_path = file_path.join("index.html"); }
    if !file_path.is_file() {
        let last = decoded.rsplit('/').next().unwrap_or("");
        if last.contains('.') && !last.is_empty() { return respond(client, 404, "Not Found", b"not found\n", "text/plain"); }
        file_path = Path::new(www).join("index.html");
    }
    match fs::read(&file_path) {
        Ok(data) => {
            let ctype = content_type(&file_path);
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nCache-Control: no-cache\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n",
                ctype, data.len()
            );
            client.write_all(head.as_bytes())?;
            if method != "HEAD" { client.write_all(&data)?; }
            client.flush()
        }
        Err(_) => respond(client, 404, "Not Found", b"not found\n", "text/plain"),
    }
}

fn content_type(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "webmanifest" => "application/manifest+json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        _ => "application/octet-stream",
    }
}

fn percent_decode(input: &str) -> String {
    let b = input.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            let hi = (b[i + 1] as char).to_digit(16);
            let lo = (b[i + 2] as char).to_digit(16);
            if let (Some(h), Some(l)) = (hi, lo) { out.push((h * 16 + l) as u8); i += 3; continue; }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_subslice() {
        assert_eq!(find_subslice(b"abc\r\n\r\ndef", b"\r\n\r\n"), Some(3));
        assert_eq!(find_subslice(b"abc", b"\r\n\r\n"), None);
    }

    #[test]
    fn decodes_percent_escapes_and_rejects_garbage() {
        assert_eq!(percent_decode("/api/ws"), "/api/ws");
        assert_eq!(percent_decode("/a%20b"), "/a b");
        assert_eq!(percent_decode("/x%2Fy"), "/x/y");
        assert_eq!(percent_decode("/bad%zz"), "/bad%zz");
    }

    #[test]
    fn proxy_routing() {
        assert!(is_proxy("/api/status"));
        assert!(is_proxy("/auth/password-login"));
        assert!(is_proxy("/api/ws"));
        assert!(is_proxy("/webapp/window"));
        assert!(is_proxy("/login"));
        assert!(!is_proxy("/"));
        assert!(!is_proxy("/app.js"));
        assert!(!is_proxy("/api"));
    }

    #[test]
    fn content_types() {
        assert_eq!(content_type(Path::new("a/index.html")), "text/html; charset=utf-8");
        assert_eq!(content_type(Path::new("a/app.js")), "text/javascript; charset=utf-8");
        assert_eq!(content_type(Path::new("a/style.css")), "text/css; charset=utf-8");
        assert_eq!(content_type(Path::new("a/b.bin")), "application/octet-stream");
    }

    #[test]
    fn rewrites_host_and_connection() {
        let head = "GET /api/status HTTP/1.1\r\nHost: hermesui.lan\r\nAccept: */*\r\n\r\n";
        let out = rewrite_head(head, "127.0.0.1:9119", false);
        assert!(out.contains("Host: 127.0.0.1:9119\r\n"));
        assert!(out.contains("Connection: close\r\n"));
        assert!(!out.contains("hermesui.lan"));
        assert!(out.ends_with("\r\n\r\n"));
    }

    #[test]
    fn keeps_websocket_upgrade_headers() {
        let head = "GET /api/ws?ticket=t HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n";
        let out = rewrite_head(head, "127.0.0.1:9119", true);
        assert!(out.contains("Connection: Upgrade\r\n"));
        assert!(out.contains("Upgrade: websocket\r\n"));
        assert!(!out.contains("Connection: close"));
    }

    #[test]
    fn serve_static_returns_index() {
        let dir = std::env::temp_dir().join(format!("simplehermesui-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("index.html"), "hello").unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let www = dir.to_str().unwrap().to_string();
        let t = thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let _ = serve_static(&mut s, "GET", "/", &www);
        });
        let mut c = TcpStream::connect(addr).unwrap();
        let mut resp = String::new();
        c.read_to_string(&mut resp).unwrap();
        t.join().unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        assert!(resp.starts_with("HTTP/1.1 200 OK"));
        assert!(resp.contains("Content-Type: text/html; charset=utf-8"));
        assert!(resp.ends_with("hello"));
    }

    #[test]
    fn serve_static_blocks_traversal() {
        let dir = std::env::temp_dir().join(format!("simplehermesui-test-trav-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let www = dir.to_str().unwrap().to_string();
        let t = thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let _ = serve_static(&mut s, "GET", "/../etc/passwd", &www);
        });
        let mut c = TcpStream::connect(addr).unwrap();
        let mut resp = String::new();
        c.read_to_string(&mut resp).unwrap();
        t.join().unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        assert!(resp.starts_with("HTTP/1.1 400 Bad Request"));
    }
}
