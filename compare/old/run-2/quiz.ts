import { Avatar, Badge, Button, Card, Html, List, Me, Num, Page, People, Row, Schema, Section, table, Top, UiSchema } from "pecu"

const QUESTIONS = [
  { text: "What is the capital of France?", options: ["Paris", "Lyon", "Marseille", "Bordeaux"], correct: 0 },
  { text: "What is the capital of Japan?", options: ["Osaka", "Kyoto", "Tokyo", "Nagoya"], correct: 2 },
  { text: "What is the capital of Australia?", options: ["Sydney", "Melbourne", "Canberra", "Perth"], correct: 2 },
  { text: "What is the capital of Canada?", options: ["Toronto", "Ottawa", "Vancouver", "Montreal"], correct: 1 },
  { text: "What is the capital of Brazil?", options: ["Rio de Janeiro", "Brasília", "São Paulo", "Salvador"], correct: 1 },
  { text: "What is the capital of Turkey?", options: ["Istanbul", "Ankara", "Izmir", "Antalya"], correct: 1 },
  { text: "What is the capital of Switzerland?", options: ["Zurich", "Geneva", "Bern", "Basel"], correct: 2 },
  { text: "What is the capital of Morocco?", options: ["Rabat", "Casablanca", "Marrakech", "Fez"], correct: 0 }
]

// One row per person per question, so two people never overwrite each other.
const Answers = table("answers", { q: Schema.Number, choice: Schema.Number })

const Msg = UiSchema.TaggedEnum({
  PickedAnswer: { q: Schema.Number, choice: Schema.Number },
  ClickedPlayAgain: {}
})

export default Html.component({
  name: "CapitalsQuiz",
  model: Schema.Struct({ index: Schema.Number }),
  message: Msg,
  queries: { answers: Answers.live, me: Me.live, people: People.live }
}).make({
  init: () => ({ index: 0 }),
  update: {
    PickedAnswer: ($, { q, choice }) => {
      const me = Me.of($.queries.me)
      return $.evolve({ index: q + 1 }).run(Answers.put(`${q}/${me.id}`, { q, choice }))
    },
    ClickedPlayAgain: ($) => {
      const answers = Answers.rows($.queries.answers)
      return answers.reduce((next, answer) => next.run(Answers.remove(answer.id)), $.evolve({ index: 0 }))
    }
  },
  view: (h, model) => {
    const me = Me.of(h.queries.me)
    const answers = Answers.rows(h.queries.answers)
    const people = People.of(h.queries.people)
    const myAnswers = answers.filter((answer) => answer.by === me.id)
    // Answers cleared by a restart put everyone back on the first question.
    const shownIndex = myAnswers.length === 0 ? 0 : Math.min(model.index, QUESTIONS.length)
    const correctOf = (personId: string) => {
      let count = 0
      for (const answer of answers) {
        if (answer.by === personId && answer.choice === QUESTIONS[answer.q]?.correct) count += 1
      }
      return count
    }

    if (shownIndex >= QUESTIONS.length) {
      const myScore = correctOf(me.id)
      const ranked = people
        .map((person) => ({ person, score: correctOf(person.id), answered: answers.filter((answer) => answer.by === person.id).length }))
        .filter((entry) => entry.answered > 0)
        .sort((a, b) => b.score - a.score)
      return Page(h, {
        footer: [Button(h, { onPress: Msg.ClickedPlayAgain() }).children("Play again")],
        children: [
          Top(h, { art: "trophy", label: "You got", value: `${myScore} of ${QUESTIONS.length}` }),
          Section(h, {
            title: "Scores",
            children: [
              List(h, {
                label: "Scores",
                children: ranked.map(({ person, score }) =>
                  Row(h, {
                    key: person.id,
                    title: person.id === me.id ? "You" : person.name,
                    leading: [Avatar(h, { name: person.name })],
                    trailing: [Num(h, { value: score })],
                    selected: person.id === me.id
                  })
                )
              })
            ]
          }),
          Section(h, {
            title: "Your answers",
            children: [
              List(h, {
                label: "Your answers",
                children: QUESTIONS.map((question, q) => {
                  const mine = myAnswers.find((answer) => answer.q === q)
                  const right = mine !== undefined && mine.choice === question.correct
                  const pick = mine === undefined ? "" : question.options[mine.choice] ?? ""
                  return Row(h, {
                    key: String(q),
                    title: question.text,
                    detail: mine === undefined
                      ? "No answer"
                      : right
                        ? `You said ${pick}`
                        : `You said ${pick}, it was ${question.options[question.correct]}`,
                    trailing: [Badge(h, { text: right ? "Right" : "Wrong", tone: right ? "success" : "destructive" })]
                  })
                })
              })
            ]
          })
        ]
      })
    }

    const question = QUESTIONS[shownIndex]!
    return Page(h, {
      children: [
        Top(h, { art: "world map", label: "Question", value: `${shownIndex + 1} of ${QUESTIONS.length}` }),
        Card(h, { children: [h.p.class("text-xl font-semibold").children(question.text)] }),
        List(h, {
          label: "Answers",
          children: question.options.map((option, choice) =>
            Row(h, { key: String(choice), title: option, onPress: Msg.PickedAnswer({ q: shownIndex, choice }) })
          )
        })
      ]
    })
  }
})
