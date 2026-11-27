// A small Rust command-line tool. It greets, and reports what it could reach from inside the seal.
fn main() {
    let name = std::env::args().nth(1).unwrap_or_else(|| "world".to_string());
    if name == "--help" {
        println!("Usage: rust-tool [name]");
        return;
    }
    let users = if std::fs::read_dir("/Users").is_ok() { "ALLOWED" } else { "refused" };
    println!("Hello, {name}, from the Rust tool. list /Users: {users}");
}
