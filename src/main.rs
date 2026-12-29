use std::fs;
use std::io::{Read, Write};
use std::net::{Shutdown, SocketAddr, TcpListener, TcpStream};
use std::path::Path;
use std::thread;

fn main() {
    let bind = std::env::args().nth(1).unwrap_or_else(|| "0.0.0.0:80".into());
    let upstream = std::env::args().nth(2).unwrap_or_else(|| "127.0.0.1:9119".into());
    let www = std::env::args().nth(3).unwrap_or_else(|| "/root/simplehermesui/www".into());
    let wake = std::env::args().nth(4).unwrap_or_else(|| "127.0.0.1:8300".into());
    let hosts = std::env::args().nth(5).unwrap_or_else(|| "hermesui.lan,127.0.0.1,localhost".into());
    let public_origin = std::env::args().nth(6).unwrap_or_else(|| "http://192.168.0.230:9119".into());
    let listener = TcpListener::bind(&bind).expect("bind failed");
    eprintln!("simplehermesui listening on {} -> gateway {}, wake {}, www {}, hosts {}, public_origin {}", bind, upstream, wake, www, hosts, public_origin);
    for conn in listener.incoming() {
        let upstream = upstream.clone();
        let www = www.clone();
        let wake = wake.clone();
        let hosts = hosts.clone();
        let public_origin = public_origin.clone();
        match conn {
            Ok(stream) => { thread::spawn(move || { let _ = handle(stream, upstream, www, wake, hosts, public_origin); }); }
            Err(e) => eprintln!("accept: {}", e),
        }
    }
}

fn find_subslice(hay: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || hay.len() < needle.len() { return None; }
    hay.windows(needle.len()).position(|w| w == needle)
}

fn handle(mut client: TcpStream, upstream: String, www: String, wake: String, hosts: String, public_origin: String) -> std::io::Result<()> {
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
    let host = header_value(&head, "host");
    if path.starts_with("/api/") || path.starts_with("/auth/") {
        let cookie = header_value(&head, "cookie");
        eprintln!("req {} {} host={} cookie={} origin={}", method, target, host, !cookie.is_empty(), header_value(&head, "origin"));
    }
    if !is_hermes_host(&host, &hosts) {
        // Any other Host (e.g. the raw LAN IP or a wake-dashboard alias) keeps the
        // pre-existing port-80 destination: the wake dashboard on its own port.
        return proxy(client, wake, &head, &extra, "", false);
    }
    if path == "/api/ui/session" && method == "GET" {
        return auth_probe(client, upstream, &head, &extra, &public_origin);
    }
    if is_proxy(&path) { proxy(client, upstream, &head, &extra, &public_origin, true) }
    else { serve_static(&mut client, &method, &path, &www) }
}

fn header_value(head: &str, name: &str) -> String {
    for line in head.split("\r\n").skip(1) {
        if let Some((n, v)) = line.split_once(':') {
            if n.trim().eq_ignore_ascii_case(name) { return v.trim().to_string(); }
        }
    }
    String::new()
}

fn host_only(host_header: &str) -> String {
    let h = host_header.trim();
    if let Some(rest) = h.strip_prefix('[') {
        if let Some(end) = rest.find(']') { return rest[..end].to_ascii_lowercase(); }
    }
    h.split(':').next().unwrap_or("").to_ascii_lowercase()
}

fn is_hermes_host(host_header: &str, hosts: &str) -> bool {
    let h = host_only(host_header);
    if h.is_empty() { return false; }
    hosts.split(',').any(|x| x.trim().eq_ignore_ascii_case(&h))
}

fn is_proxy(path: &str) -> bool {
    path == "/login" || path.starts_with("/api/") || path.starts_with("/auth/") || path.starts_with("/webapp/")
}

fn proxy(mut client: TcpStream, upstream: String, head: &str, extra: &[u8], public_origin: &str, rewrite_origin: bool) -> std::io::Result<()> {
    let is_upgrade = head.to_ascii_lowercase().contains("upgrade: websocket");
    let addr: SocketAddr = match upstream.parse() { Ok(a) => a, Err(_) => return Ok(()) };
    let mut up = match TcpStream::connect(addr) {
        Ok(s) => s,
        Err(_) => { let _ = respond(&mut client, 502, "Bad Gateway", b"gateway unreachable\n", "text/plain"); return Ok(()); }
    };
    let _ = up.set_nodelay(true);
    let out = rewrite_head(head, &upstream, is_upgrade, public_origin, rewrite_origin);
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


/// Proxy-local auth probe: asks the gateway's /api/auth/me with the client's cookie,
/// but always answers the browser with HTTP 200 `{authenticated: bool}` so a logged-out
/// visit does not log a 401 console error (which costs Lighthouse best-practices) while
/// keeping the gateway's own 401 contract intact for other callers.
fn auth_probe(mut client: TcpStream, upstream: String, head: &str, extra: &[u8], public_origin: &str) -> std::io::Result<()> {
    let unauth = b"{\"authenticated\":false}";
    let addr: SocketAddr = match upstream.parse() { Ok(a) => a, Err(_) => return respond(&mut client, 502, "Bad Gateway", b"{\"authenticated\":false,\"gateway\":\"unreachable\"}", "application/json") };
    let mut up = match TcpStream::connect(addr) {
        Ok(s) => s,
        Err(_) => return respond(&mut client, 502, "Bad Gateway", b"{\"authenticated\":false,\"gateway\":\"unreachable\"}", "application/json"),
    };
    let _ = up.set_nodelay(true);
    let probe_head = replace_request_target(head, "/api/auth/me");
    let out = rewrite_head(&probe_head, &upstream, false, public_origin, true);
    up.write_all(out.as_bytes())?;
    if !extra.is_empty() { up.write_all(extra)?; }
    let mut resp: Vec<u8> = Vec::new();
    let mut tmp = [0u8; 4096];
    loop {
        match up.read(&mut tmp) {
            Ok(0) => break,
            Ok(n) => {
                resp.extend_from_slice(&tmp[..n]);
                if resp.len() > 65536 { break; }
            }
            Err(_) => break,
        }
    }
    let code = response_status(&String::from_utf8_lossy(&resp));
    if code == 200 {
        respond(&mut client, 200, "OK", b"{\"authenticated\":true}", "application/json")
    } else {
        respond(&mut client, 200, "OK", unauth, "application/json")
    }
}

fn replace_request_target(head: &str, target: &str) -> String {
    let mut out = String::new();
    let mut lines = head.split("\r\n");
    let first = lines.next().unwrap_or("");
    let mut parts = first.split_whitespace();
    let method = parts.next().unwrap_or("GET");
    let version = parts.nth(1).unwrap_or("HTTP/1.1");
    out.push_str(&format!("{} {} {}\r\n", method, target, version));
    for line in lines {
        if line.is_empty() { continue; }
        out.push_str(line);
        out.push_str("\r\n");
    }
    out.push_str("\r\n");
    out
}

fn response_status(resp: &str) -> u16 {
    resp.split("\r\n").next().unwrap_or("")
        .split_whitespace().nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(0)
}

fn rewrite_head(head: &str, upstream: &str, is_upgrade: bool, public_origin: &str, rewrite_origin: bool) -> String {
    let mut out = String::new();
    let mut lines = head.split("\r\n");
    if let Some(request_line) = lines.next() { out.push_str(request_line); out.push_str("\r\n"); }
    let mut had_connection = false;
    for line in lines {
        if line.is_empty() { continue; }
        let name = line.split(':').next().unwrap_or("").trim();
        let value = line.split_once(':').map(|x| x.1.trim()).unwrap_or("");
        if name.eq_ignore_ascii_case("host") {
            out.push_str(&format!("Host: {}\r\n", upstream));
        } else if rewrite_origin && name.eq_ignore_ascii_case("origin") {
            // The Webapp's own_origin_cookie_writes gate compares the browser's Origin with the
            // listener's public_url. Present the listener's public origin, since the browser's
            // page origin (hermesui.lan) is a reverse-proxy alias it does not know.
            out.push_str(&format!("Origin: {}\r\n", public_origin));
        } else if rewrite_origin && name.eq_ignore_ascii_case("referer") {
            out.push_str(&format!("Referer: {}\r\n", rewrite_referer(value, public_origin)));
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

fn rewrite_referer(value: &str, public_origin: &str) -> String {
    if let Some(pos) = value.find("://") {
        let rest = &value[pos + 3..];
        if let Some(slash) = rest.find('/') {
            return format!("{}{}", public_origin.trim_end_matches('/'), &rest[slash..]);
        }
    }
    public_origin.to_string()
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
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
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
        assert_eq!(content_type(Path::new("a/katex.woff2")), "font/woff2");
    }

    #[test]
    fn rewrites_host_and_connection() {
        let head = "GET /api/status HTTP/1.1\r\nHost: hermesui.lan\r\nAccept: */*\r\n\r\n";
        let out = rewrite_head(head, "127.0.0.1:9119", false, "", false);
        assert!(out.contains("Host: 127.0.0.1:9119\r\n"));
        assert!(out.contains("Connection: close\r\n"));
        assert!(!out.contains("hermesui.lan"));
        assert!(out.ends_with("\r\n\r\n"));
    }

    #[test]
    fn keeps_websocket_upgrade_headers() {
        let head = "GET /api/ws?ticket=t HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n";
        let out = rewrite_head(head, "127.0.0.1:9119", true, "", false);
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

    #[test]
    fn header_and_host_parsing() {
        let head = "GET / HTTP/1.1\r\nHost: HermesUI.LAN:80\r\nUser-Agent: x\r\n\r\n";
        assert_eq!(header_value(head, "host"), "HermesUI.LAN:80");
        assert_eq!(header_value(head, "missing"), "");
        assert_eq!(host_only("HermesUI.LAN:80"), "hermesui.lan");
        assert_eq!(host_only("[::1]:80"), "::1");
        assert_eq!(host_only("plain.host"), "plain.host");
    }

    #[test]
    fn dispatches_hermes_vs_other_hosts() {
        let hosts = "hermesui.lan,127.0.0.1,localhost";
        assert!(is_hermes_host("hermesui.lan", hosts));
        assert!(is_hermes_host("hermesui.lan:80", hosts));
        assert!(is_hermes_host("localhost:9130", hosts));
        assert!(!is_hermes_host("192.168.0.230", hosts));
        assert!(!is_hermes_host("", hosts));
    }

    #[test]
    fn rewrites_origin_and_referer_to_public_origin() {
        let head = "POST /api/webapp/socket-ticket HTTP/1.1\r\nHost: hermesui.lan\r\nOrigin: http://hermesui.lan\r\nReferer: http://hermesui.lan/index.html?x=1\r\n\r\n";
        let out = rewrite_head(head, "127.0.0.1:9119", false, "http://192.168.0.230:9119", true);
        assert!(out.contains("Origin: http://192.168.0.230:9119\r\n"));
        assert!(out.contains("Referer: http://192.168.0.230:9119/index.html?x=1\r\n"));
    }

    #[test]
    fn replaces_request_target_and_parses_status() {
        let head = "GET /api/ui/session?x=1 HTTP/1.1\r\nHost: hermesui.lan\r\nCookie: a=b\r\n\r\n";
        let out = replace_request_target(head, "/api/auth/me");
        assert!(out.starts_with("GET /api/auth/me HTTP/1.1\r\n"));
        assert!(out.contains("Cookie: a=b\r\n"));
        assert!(out.ends_with("\r\n\r\n"));
        assert_eq!(response_status("HTTP/1.1 401 Unauthorized\r\ncontent-length: 0\r\n\r\n"), 401);
        assert_eq!(response_status("HTTP/1.1 200 OK\r\n\r\n"), 200);
        assert_eq!(response_status("garbage"), 0);
    }

    fn auth_probe_against(fake_status: &'static str, fake_body: &'static str) -> String {
        let up_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let up_addr = up_listener.local_addr().unwrap();
        let up = thread::spawn(move || {
            let (mut s, _) = up_listener.accept().unwrap();
            let mut req = [0u8; 4096];
            let n = s.read(&mut req).unwrap_or(0);
            let req = String::from_utf8_lossy(&req[..n]).to_string();
            assert!(req.starts_with("GET /api/auth/me HTTP/1.1\r\n"), "unexpected upstream request: {}", req);
            let resp = format!("HTTP/1.1 {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", fake_status, fake_body.len(), fake_body);
            let _ = s.write_all(resp.as_bytes());
        });
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let t = thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let mut buf = [0u8; 4096];
            let n = s.read(&mut buf).unwrap_or(0);
            let head = String::from_utf8_lossy(&buf[..n]).to_string();
            let _ = auth_probe(s, up_addr.to_string(), &head, &[], "http://192.168.0.230:9119");
        });
        let mut c = TcpStream::connect(addr).unwrap();
        c.write_all(b"GET /api/ui/session HTTP/1.1\r\nHost: hermesui.lan\r\nCookie: sid=x\r\n\r\n").unwrap();
        let mut resp = String::new();
        c.read_to_string(&mut resp).unwrap();
        t.join().unwrap();
        up.join().unwrap();
        resp
    }

    #[test]
    fn auth_probe_turns_401_into_200_false() {
        let resp = auth_probe_against("401 Unauthorized", "{\"error\":\"unauthenticated\"}");
        assert!(resp.starts_with("HTTP/1.1 200 OK"), "{}", resp);
        assert!(resp.ends_with("{\"authenticated\":false}"), "{}", resp);
    }

    #[test]
    fn auth_probe_reports_true_when_gateway_200() {
        let resp = auth_probe_against("200 OK", "{\"user\":\"haxxor\"}");
        assert!(resp.starts_with("HTTP/1.1 200 OK"), "{}", resp);
        assert!(resp.ends_with("{\"authenticated\":true}"), "{}", resp);
    }

    #[test]
    fn leaves_origin_alone_when_not_rewriting() {
        let head = "POST /x HTTP/1.1\r\nHost: h\r\nOrigin: http://hermesui.lan\r\n\r\n";
        let out = rewrite_head(head, "127.0.0.1:8300", false, "http://192.168.0.230:9119", false);
        assert!(out.contains("Origin: http://hermesui.lan\r\n"));
    }
}
