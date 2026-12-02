const REMOTE: &str = "PIPEWIRE_REMOTE";
const UNREACHABLE: &str = "/nonexistent";

/// WebKitGTK lit le micro par `pipewiresrc` ou `pulsesrc`, selon l'ordre où il
/// découvre les périphériques. Avec `pipewiresrc`, `getUserMedia` réussit mais
/// ne rend que des zéros. PipeWire injoignable, il ne reste que `pulsesrc`.
pub fn capture_through_pulse() {
    if std::env::var_os(REMOTE).is_none() {
        std::env::set_var(REMOTE, UNREACHABLE);
    }
}

pub fn restore_pipewire(vars: &mut Vec<(String, String)>) {
    if std::env::var(REMOTE).as_deref() == Ok(UNREACHABLE) {
        vars.push((REMOTE.into(), String::new()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_sidecar_keeps_pipewire() {
        capture_through_pulse();
        let mut vars = Vec::new();
        restore_pipewire(&mut vars);
        assert_eq!(std::env::var(REMOTE).as_deref(), Ok(UNREACHABLE));
        assert_eq!(vars, vec![(REMOTE.to_string(), String::new())]);
    }
}
