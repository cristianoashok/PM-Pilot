//! The document store, kept in SQLite (pmpilot.db in the data folder).
//! Documents are JSON objects at paths like "projects/<id>/project/scope". The order documents were first written in
//! is kept (the Node store kept it too), because a query without a sort, and ties in a sort, follow it.
//! On first start an existing db.json (from the earlier Node server) is copied in once; db.json itself is left as it was.

use std::path::Path;
use std::sync::Mutex;

use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64URL;
use base64::Engine;
use rand::RngCore;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Map, Value};

use crate::http::Fail;
use crate::js;

pub struct Store { db: Mutex<Connection> }

/// Store.clean: empty parts dropped, "." and ".." refused.
pub fn clean(p: &str) -> Result<String, Fail> {
    let s: Vec<&str> = p.split('/').filter(|x| !x.is_empty()).collect();
    if s.is_empty() || s.iter().any(|x| *x == "." || *x == "..") { return Err(Fail::new(400, "Bad path")); }
    Ok(s.join("/"))
}

fn last(p: &str) -> String { p.rsplit('/').next().unwrap_or("").to_string() }

fn db_err(_: rusqlite::Error) -> Fail { Fail::new(500, "Something went wrong on the server") }

impl Store {
    /// Opens (or creates) pmpilot.db, and copies db.json and access.json in when the database is new.
    pub fn open(dir: &Path) -> Result<Store, String> {
        let _ = std::fs::create_dir_all(dir);
        let file = dir.join("pmpilot.db");
        let fresh = !file.exists();
        let c = Connection::open(&file).map_err(|e| format!("Could not open {}: {e}", file.display()))?;
        c.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
            CREATE TABLE IF NOT EXISTS docs (path TEXT PRIMARY KEY, pos INTEGER NOT NULL, data TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS docs_pos ON docs(pos);
            CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);").map_err(|e| e.to_string())?;
        // the database and its write-ahead files hold project data: readable by this account only
        for f in [file.clone(), dir.join("pmpilot.db-wal"), dir.join("pmpilot.db-shm")] { if f.exists() { crate::audit::restrict(&f); } }
        if fresh {
            let old = dir.join("db.json");
            if old.exists() {
                let text = std::fs::read_to_string(&old).map_err(|e| format!("Could not read {}: {e}", old.display()))?;
                let o: Value = serde_json::from_str(&text).map_err(|e| format!("Could not read {}: {e}", old.display()))?;
                let tx = c.unchecked_transaction().map_err(|e| e.to_string())?;
                if let Some(docs) = o.get("docs").and_then(|d| d.as_object()) {
                    for (i, (k, v)) in docs.iter().enumerate() { tx.execute("INSERT INTO docs(path,pos,data) VALUES(?1,?2,?3)", params![k, i as i64, v.to_string()]).map_err(|e| e.to_string())?; }
                }
                let rev = o.get("rev").and_then(|r| r.as_i64()).filter(|r| *r != 0).unwrap_or(1);
                tx.execute("INSERT OR REPLACE INTO meta(k,v) VALUES('rev',?1)", params![rev.to_string()]).map_err(|e| e.to_string())?;
                tx.commit().map_err(|e| e.to_string())?;
            }
            let acc = dir.join("access.json");
            if acc.exists() {
                let text = std::fs::read_to_string(&acc).map_err(|e| format!("Could not read {}: {e}", acc.display()))?;
                let _: Value = serde_json::from_str(&text).map_err(|e| format!("Could not read {}: {e}", acc.display()))?;
                c.execute("INSERT OR REPLACE INTO meta(k,v) VALUES('access',?1)", params![text]).map_err(|e| e.to_string())?;
            }
        }
        Ok(Store { db: Mutex::new(c) })
    }

    pub fn meta(&self, k: &str) -> Option<String> {
        self.db.lock().unwrap().query_row("SELECT v FROM meta WHERE k=?1", params![k], |r| r.get(0)).optional().ok().flatten()
    }
    pub fn set_meta(&self, k: &str, v: &str) {
        let _ = self.db.lock().unwrap().execute("INSERT OR REPLACE INTO meta(k,v) VALUES(?1,?2)", params![k, v]);
    }

    pub fn rev(&self) -> i64 { self.meta("rev").and_then(|v| v.parse().ok()).unwrap_or(1) }
    fn bump(c: &Connection) -> Result<(), Fail> {
        c.execute("INSERT INTO meta(k,v) VALUES('rev','2') ON CONFLICT(k) DO UPDATE SET v = CAST(CAST(v AS INTEGER) + 1 AS TEXT)", []).map_err(db_err)?;
        Ok(())
    }

    fn read(c: &Connection, p: &str) -> Result<Option<Value>, Fail> {
        let s: Option<String> = c.query_row("SELECT data FROM docs WHERE path=?1", params![p], |r| r.get(0)).optional().map_err(db_err)?;
        Ok(s.and_then(|s| serde_json::from_str(&s).ok()))
    }
    /// writes a document; a new path goes after every other, an existing one keeps its place
    fn write(c: &Connection, p: &str, v: &Value) -> Result<(), Fail> {
        c.execute("INSERT INTO docs(path,pos,data) VALUES(?1,(SELECT COALESCE(MAX(pos),-1)+1 FROM docs),?2) ON CONFLICT(path) DO UPDATE SET data=excluded.data", params![p, v.to_string()]).map_err(db_err)?;
        Ok(())
    }

    pub fn has_prefix(&self, pre: &str) -> Result<bool, Fail> {
        let pre = clean(pre)? + "/";
        let c = self.db.lock().unwrap();
        let n: i64 = c.query_row("SELECT COUNT(*) FROM docs WHERE substr(path,1,?2)=?1", params![pre, pre.len() as i64], |r| r.get(0)).map_err(db_err)?;
        Ok(n > 0)
    }

    /// deletes everything under a prefix except what is under prefix/keep
    pub fn delete_prefix(&self, pre: &str, keep: Option<&str>) -> Result<usize, Fail> {
        let pre = clean(pre)? + "/";
        let c = self.db.lock().unwrap();
        let n = match keep {
            Some(k) => { let kp = format!("{pre}{k}/"); c.execute("DELETE FROM docs WHERE substr(path,1,?2)=?1 AND substr(path,1,?4)<>?3", params![pre, pre.len() as i64, kp, kp.len() as i64]).map_err(db_err)? }
            None => c.execute("DELETE FROM docs WHERE substr(path,1,?2)=?1", params![pre, pre.len() as i64]).map_err(db_err)?,
        };
        if n > 0 { Self::bump(&c)?; }
        Ok(n)
    }

    pub fn get(&self, p: &str) -> Result<Value, Fail> {
        let p = clean(p)?;
        let c = self.db.lock().unwrap();
        Ok(match Self::read(&c, &p)? {
            Some(v) => json!({ "exists": true, "id": last(&p), "data": v }),
            None => json!({ "exists": false, "id": last(&p), "data": null }),
        })
    }

    pub fn set(&self, p: &str, data: Option<&Value>) -> Result<Value, Fail> {
        let p = clean(p)?;
        let Some(d @ Value::Object(_)) = data else { return Err(Fail::new(400, "A document must be an object")) };
        let c = self.db.lock().unwrap();
        Self::write(&c, &p, d)?;
        Self::bump(&c)?;
        Ok(json!({ "id": last(&p) }))
    }

    /// a patch of "a.b.c": value pairs; "__delete__" removes the key
    pub fn update(&self, p: &str, patch: Option<&Value>) -> Result<Value, Fail> {
        let p = clean(p)?;
        let c = self.db.lock().unwrap();
        let Some(mut next) = Self::read(&c, &p)? else { return Err(Fail::new(404, "No document to update")) };
        let entries: Vec<(String, Value)> = match patch {
            Some(Value::Object(m)) => m.iter().map(|(k, v)| (k.clone(), v.clone())).collect(),
            Some(Value::Array(a)) => a.iter().enumerate().map(|(i, v)| (i.to_string(), v.clone())).collect(),
            Some(Value::String(s)) => s.encode_utf16().enumerate().map(|(i, u)| (i.to_string(), json!(String::from_utf16_lossy(&[u])))).collect(),
            _ => vec![],
        };
        for (k, v) in entries {
            let parts: Vec<&str> = k.split('.').collect();
            let del = v == json!("__delete__");
            apply(&mut next, &parts, v, del);
        }
        Self::write(&c, &p, &next)?;
        Self::bump(&c)?;
        Ok(json!({ "id": last(&p) }))
    }

    pub fn add(&self, col: &str, data: Option<&Value>) -> Result<Value, Fail> {
        let mut b = [0u8; 10];
        rand::thread_rng().fill_bytes(&mut b);
        let id = B64URL.encode(b);
        self.set(&format!("{}/{id}", clean(col)?), data)?;
        Ok(json!({ "id": id }))
    }

    pub fn delete(&self, p: &str) -> Result<Value, Fail> {
        let p = clean(p)?;
        let c = self.db.lock().unwrap();
        c.execute("DELETE FROM docs WHERE path=?1", params![p]).map_err(db_err)?;
        Self::bump(&c)?;
        Ok(json!({}))
    }

    /// all documents directly inside a collection, then where / orderBy / limit
    pub fn query(&self, col: &str, q: Option<&Value>) -> Result<Vec<Value>, Fail> {
        let col = clean(col)?;
        let pre = format!("{col}/");
        let mut rows: Vec<(String, Value)> = {
            let c = self.db.lock().unwrap();
            let mut st = c.prepare("SELECT path, data FROM docs WHERE substr(path,1,?2)=?1 ORDER BY pos").map_err(db_err)?;
            let it = st.query_map(params![pre, pre.len() as i64], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(db_err)?;
            it.filter_map(|x| x.ok()).filter(|(p, _)| !p[pre.len()..].contains('/'))
                .filter_map(|(p, d)| serde_json::from_str(&d).ok().map(|v| (p[pre.len()..].to_string(), v))).collect()
        };
        let empty = json!({});
        let q = match q { Some(v @ Value::Object(_)) => v, _ => &empty };
        if let Some(w) = q.get("where").filter(|w| !w.is_null()) {
            let Value::Array(w) = w else { return Err(Fail::new(500, "Something went wrong on the server")) };
            for cond in w {
                let at = |i: usize| match cond { Value::Array(a) => a.get(i), Value::Object(m) => m.get(&i.to_string()), _ => None };
                let f = crate::auth::js_text(at(0));
                let op = crate::auth::js_text(at(1));
                let val = at(2);
                let mut keep = Vec::with_capacity(rows.len());
                for (id, d) in rows {
                    let x = js::field(&d, &f);
                    let ok = match op.as_str() {
                        "==" | "===" => js::same(x, val),
                        "!=" => !js::same(x, val),
                        "<" => js::lt(x, val), "<=" => js::le(x, val), ">" => js::gt(x, val), ">=" => js::ge(x, val),
                        "in" => matches!(val, Some(Value::Array(a)) if a.iter().any(|v| js::same(Some(v), x))),
                        "array-contains" => matches!(x, Some(Value::Array(a)) if a.iter().any(|v| js::same(Some(v), val))),
                        _ => return Err(Fail::new(400, &format!("Unsupported operator {op}"))),
                    };
                    if ok { keep.push((id, d)); }
                }
                rows = keep;
            }
        }
        let order: Vec<(String, String)> = match q.get("orderBy") {
            Some(Value::Array(a)) => a.iter().map(|o| match o {
                Value::Array(x) => (crate::auth::js_text(x.first()), x.get(1).and_then(|d| d.as_str()).unwrap_or("").to_string()),
                Value::String(s) => (s.chars().next().map(|c| c.to_string()).unwrap_or_default(), s.chars().nth(1).map(|c| c.to_string()).unwrap_or_default()),
                _ => ("undefined".into(), String::new()),
            }).collect(),
            _ => vec![],
        };
        for (f, dir) in order.iter().rev() {
            stable_sort(&mut rows, |a, b| {
                let (x, y) = (js::field(&a.1, f), js::field(&b.1, f));
                let c = if js::lt(x, y) { std::cmp::Ordering::Less } else if js::gt(x, y) { std::cmp::Ordering::Greater } else { std::cmp::Ordering::Equal };
                if dir == "desc" { c.reverse() } else { c }
            });
        }
        if order.is_empty() { stable_sort(&mut rows, |a, b| js::str_cmp(&a.0, &b.0)); }
        if let Some(l) = q.get("limit").and_then(|l| l.as_f64()) { if l > 0.0 { rows.truncate(l.trunc() as usize); } }
        Ok(rows.into_iter().map(|(id, data)| json!({ "id": id, "data": data })).collect())
    }
}

/// A stable merge sort that accepts any comparison, even an inconsistent one (values of mixed types),
/// where the standard sort may stop the program.
fn stable_sort<T, F: Fn(&T, &T) -> std::cmp::Ordering>(v: &mut Vec<T>, cmp: F) {
    fn go<T, F: Fn(&T, &T) -> std::cmp::Ordering>(v: Vec<T>, cmp: &F) -> Vec<T> {
        if v.len() <= 1 { return v; }
        let mut v = v;
        let right = v.split_off(v.len() / 2);
        let (l, r) = (go(v, cmp), go(right, cmp));
        let mut out = Vec::with_capacity(l.len() + r.len());
        let (mut li, mut ri) = (l.into_iter().peekable(), r.into_iter().peekable());
        loop {
            match (li.peek(), ri.peek()) {
                (Some(a), Some(b)) => { if cmp(b, a) == std::cmp::Ordering::Less { out.push(ri.next().unwrap()); } else { out.push(li.next().unwrap()); } }
                (Some(_), None) => out.push(li.next().unwrap()),
                (None, Some(_)) => out.push(ri.next().unwrap()),
                (None, None) => break,
            }
        }
        out
    }
    let taken = std::mem::take(v);
    *v = go(taken, &cmp);
}

fn index_of(key: &str) -> Option<usize> { key.parse::<usize>().ok().filter(|i| i.to_string() == key) }

/// One "a.b.c": value of an update. Steps that are not objects or lists become {} (as in the Node store);
/// a named key on a list is lost when the list is saved, so it changes nothing.
fn apply(o: &mut Value, parts: &[&str], v: Value, del: bool) {
    let key = parts[0];
    if parts.len() == 1 {
        match o {
            Value::Object(m) => { if del { m.shift_remove(key); } else { m.insert(key.to_string(), v); } }
            Value::Array(a) => if let Some(i) = index_of(key) { if del { if i < a.len() { a[i] = Value::Null; } } else { if a.len() <= i { a.resize(i + 1, Value::Null); } a[i] = v; } },
            _ => {}
        }
        return;
    }
    let child = match o {
        Value::Object(m) => m.entry(key.to_string()).or_insert(Value::Null),
        Value::Array(a) => match index_of(key) { Some(i) => { if a.len() <= i { a.resize(i + 1, Value::Null); } &mut a[i] } None => return },
        _ => return,
    };
    if !matches!(child, Value::Object(_) | Value::Array(_)) { *child = Value::Object(Map::new()); }
    apply(child, &parts[1..], v, del);
}
