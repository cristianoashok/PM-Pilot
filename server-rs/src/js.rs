//! Small pieces of JavaScript behaviour the Node server relies on, so answers match it exactly:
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
