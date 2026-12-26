use crate::check::check_code;
use crate::disk::{Kind, look_at};
use crate::finding::Answer;
use crate::protocol::Settings;
use crate::workspace::{go_back, resolve};

pub fn check_before(mut settings: Settings, root: &str, since: &str) -> Result<Answer, String> {
	let start = go_back(root, since)?;
	if !start.has_changes {
		return Ok(Answer { findings: Vec::new(), files: 0, start: Some(start) });
	}
	settings.configs.retain(|config| look_at(&resolve(root, config)).kind == Kind::File);
	let mut answer = check_code(&settings, root)
		.map_err(|problem| format!("--new cannot check your code as it was at {}. {problem}", start.name))?;
	for finding in &mut answer.findings {
		finding.file = start.name_now(&finding.file).to_owned();
	}
	Ok(Answer { start: Some(start), ..answer })
}
