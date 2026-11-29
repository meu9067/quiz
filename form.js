// Quiz: enter the correct name to win
// Answer is case-insensitive: "charles de foucauld"

function createQuiz() {
	const container = document.createElement("div");
	container.className = "quiz-container";

	const question = document.createElement("p");
	question.textContent = "Who was a French Catholic priest and hermit who lived among the Tuareg in the Sahara?";
	container.appendChild(question);

	const form = document.createElement("form");
	form.id = "quiz-form";

	const input = document.createElement("input");
	input.type = "text";
	input.id = "quiz-answer";
	input.name = "answer";
	input.placeholder = "Type your answer here";
	input.autocomplete = "off";
	form.appendChild(input);

	const submit = document.createElement("button");
	submit.type = "submit";
	submit.textContent = "Submit";
	form.appendChild(submit);

	const result = document.createElement("p");
	result.id = "quiz-result";
	container.appendChild(form);
	container.appendChild(result);

	form.addEventListener("submit", (event) => {
		event.preventDefault();
		checkAnswer(input.value, result);
	});

	document.body.appendChild(container);
}

function checkAnswer(value, resultElement) {
	const ANSWER = "charles de foucauld";
	const normalized = value.trim().toLowerCase();

	if (normalized === ANSWER) {
		resultElement.textContent = "Correct! You win! 🎉";
		resultElement.style.color = "green";
	} else {
		resultElement.textContent = "Wrong answer, try again.";
		resultElement.style.color = "red";
	}
}

document.addEventListener("DOMContentLoaded", createQuiz);

module.exports = { checkAnswer };
