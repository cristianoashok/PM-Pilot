//! Small pieces of JavaScript behaviour the answers depend on (the app is JavaScript, and the data was first written by a Node server):
//! comparing values with < and >, comparing strings in UTF-16 order, JSON.stringify equality.

use std::cmp::Ordering;

use serde_json::Value;

/// JavaScript string comparison: by UTF-16 code units.
pub fn str_cmp(a: &str, b: &str) -> Ordering { a.encode_utf16().cmp(b.encode_utf16()) }

/// JSON.stringify(a) === JSON.stringify(b); None is `undefined`.
pub fn same(a: Option<&Value>, b: Option<&Value>) -> bool {
    match (a, b) { (None, None) => true, (Some(x), Some(y)) => x.to_string() == y.to_string(), _ => false }
}

/// ToPrimitive then: both strings compare as strings, otherwise as numbers.
enum Prim { Str(String), Num(f64) }

fn prim(v: Option<&Value>) -> Prim {
    match v {
        None => Prim::Num(f64::NAN),
        Some(Value::Null) => Prim::Num(0.0),
        Some(Value::Bool(b)) => Prim::Num(if *b { 1.0 } else { 0.0 }),
        Some(Value::Number(n)) => Prim::Num(n.as_f64().unwrap_or(f64::NAN)),
        Some(Value::String(s)) => Prim::Str(s.clone()),
        Some(v @ Value::Array(_)) => Prim::Str(crate::auth::js_text(Some(v))),
        Some(Value::Object(_)) => Prim::Str("[object Object]".into()),
    }
}

fn to_num(s: &str) -> f64 {
    let t = s.trim();
    if t.is_empty() { return 0.0; }
    if let Some(h) = t.strip_prefix("0x").or_else(|| t.strip_prefix("0X")) { return i64::from_str_radix(h, 16).map(|n| n as f64).unwrap_or(f64::NAN); }
    match t { "Infinity" | "+Infinity" => f64::INFINITY, "-Infinity" => f64::NEG_INFINITY, _ => if t.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | 'e' | 'E' | '+' | '-')) { t.parse().unwrap_or(f64::NAN) } else { f64::NAN } }
}

/// The result of `a < b` in JavaScript: Some(ordering) when comparable, None when either side is NaN.
pub fn compare(a: Option<&Value>, b: Option<&Value>) -> Option<Ordering> {
    match (prim(a), prim(b)) {
        (Prim::Str(x), Prim::Str(y)) => Some(str_cmp(&x, &y)),
        (x, y) => {
            let f = |p: Prim| match p { Prim::Num(n) => n, Prim::Str(s) => to_num(&s) };
            f(x).partial_cmp(&f(y))
        }
    }
}

pub fn lt(a: Option<&Value>, b: Option<&Value>) -> bool { compare(a, b) == Some(Ordering::Less) }
pub fn gt(a: Option<&Value>, b: Option<&Value>) -> bool { compare(a, b) == Some(Ordering::Greater) }
pub fn le(a: Option<&Value>, b: Option<&Value>) -> bool { matches!(compare(a, b), Some(Ordering::Less | Ordering::Equal)) }
pub fn ge(a: Option<&Value>, b: Option<&Value>) -> bool { matches!(compare(a, b), Some(Ordering::Greater | Ordering::Equal)) }

/// `a[x]` for a path step: object keys and array indexes.
pub fn step<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    match v {
        Value::Object(m) => m.get(key),
        Value::Array(a) => key.parse::<usize>().ok().filter(|i| i.to_string() == key).and_then(|i| a.get(i)),
        _ => None,
    }
}

/// field(o, "a.b.c") as the Node store reads it.
pub fn field<'a>(o: &'a Value, f: &str) -> Option<&'a Value> {
    let mut cur = Some(o);
    for part in f.split('.') {
        cur = match cur { None | Some(Value::Null) => return None, Some(v) => step(v, part) };
    }
    cur
}

/// encodeURIComponent
pub fn encode_uri_component(s: &str) -> String {
    let mut out = String::new();
    for b in s.as_bytes() {
        let c = *b as char;
        if c.is_ascii_alphanumeric() || "-_.!~*'()".contains(c) { out.push(c); } else { out.push_str(&format!("%{:02X}", b)); }
    }
    out
}

/// A key JavaScript treats as an array index: such keys come first in an object, in number order.
fn index_key(k: &str) -> Option<u64> { k.parse::<u64>().ok().filter(|n| n.to_string() == k && *n < 4_294_967_295) }

/// The order a JavaScript object gives its keys: index-like keys in number order, then the rest as inserted.
pub fn js_key_order<T>(items: Vec<(String, T)>) -> Vec<(String, T)> {
    let (mut idx, rest): (Vec<_>, Vec<_>) = items.into_iter().partition(|(k, _)| index_key(k).is_some());
    idx.sort_by_key(|(k, _)| index_key(k).unwrap());
    idx.into_iter().chain(rest).collect()
}

/// `x || fallback` for a JSON value
pub fn or<'a>(v: Option<&'a Value>, fallback: &'a Value) -> &'a Value {
    match v { Some(x) if truthy(x) => x, _ => fallback }
}
pub fn truthy(v: &Value) -> bool { !matches!(v, Value::Null | Value::Bool(false)) && !matches!(v, Value::String(s) if s.is_empty()) && !matches!(v, Value::Number(n) if n.as_f64() == Some(0.0)) }

/// Number.prototype.toString for a finite number, as JSON.stringify writes it.
pub fn js_num(x: f64) -> String {
    if !x.is_finite() { return "null".into(); }
    if x == 0.0 { return "0".into(); }
    let neg = x < 0.0;
    let a = x.abs();
    let sci = format!("{:e}", a); // shortest digits, like "1.5e21"
    let (mant, exp) = sci.split_once('e').unwrap_or((&sci, "0"));
    let e: i32 = exp.parse().unwrap_or(0);
    let digits: String = mant.chars().filter(|c| c.is_ascii_digit()).collect();
    let digits = digits.trim_end_matches('0');
    let digits = if digits.is_empty() { "0" } else { digits };
    let k = digits.len() as i32;
    let n = e + 1;
    let body = if k <= n && n <= 21 {
        format!("{digits}{}", "0".repeat((n - k) as usize))
    } else if 0 < n && n <= 21 {
        format!("{}.{}", &digits[..n as usize], &digits[n as usize..])
    } else if -6 < n && n <= 0 {
        format!("0.{}{digits}", "0".repeat((-n) as usize))
    } else {
        let m = if k == 1 { digits.to_string() } else { format!("{}.{}", &digits[..1], &digits[1..]) };
        format!("{m}e{}{}", if n - 1 >= 0 { "+" } else { "-" }, (n - 1).abs())
    };
    if neg { format!("-{body}") } else { body }
}

/// JSON.stringify of one value, with numbers written the way JavaScript writes them.
pub fn js_json(v: &Value) -> String {
    match v {
        Value::Number(n) => if n.is_i64() || n.is_u64() { n.to_string() } else { js_num(n.as_f64().unwrap_or(f64::NAN)) },
        Value::Array(a) => format!("[{}]", a.iter().map(js_json).collect::<Vec<_>>().join(",")),
        Value::Object(m) => format!("{{{}}}", m.iter().map(|(k, v)| format!("{}:{}", Value::String(k.clone()), js_json(v))).collect::<Vec<_>>().join(",")),
        other => other.to_string(),
    }
}
