mod cache;
mod check;
mod confirm;
mod crew;
mod disk;
mod evidence;
mod facts;
mod finding;
mod fix;
mod lane;
mod loading;
mod protocol;
mod recall;
mod skipped;
mod syntax;
mod threads;
mod tried;
mod useless;
mod workspace;

use std::io::{Read, Result, stdin};
use std::process::exit;

#[global_allocator]
static GLOBAL: mimalloc_safe::MiMalloc = mimalloc_safe::MiMalloc;

fn answer(input: &str) -> String {
	protocol::write(protocol::read(input).and_then(|settings| check::check(&settings)))
}

fn stop_with_the_command() {
	let _ = stdin().read(&mut [0]);
	exit(1)
}

fn main() -> Result<()> {
	let mut input = String::new();
	stdin().read_line(&mut input)?;
	std::thread::spawn(stop_with_the_command);
	tsrs_core::fast::set_enabled(true);
	tsrs_compiler::enable_lazy_dts();
	println!("{}", threads::with_large_stack(|| answer(&input)));
	exit(0)
}
