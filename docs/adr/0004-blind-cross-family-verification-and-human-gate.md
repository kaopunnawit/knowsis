# Blind cross-family verification and a human publish gate

Every Claim goes through rule checks in code, then a verifier from a different model family than the writer, which sees only the Claim and the evidence its Citation points to, never the writer's reasoning. Every Flag needs a person's Review, and nothing is published while a high-severity Flag is open. A model reviewing its own output tends to repeat its own mistakes, and in medical education a wrong fact learned today can become a wrong decision for a patient later.

Amended on 14 Dec 2026, by the owner: Automatic no longer moves the check to another Connection. It runs on one Connection, the person's main one, and its verifier leaves the writer's family only for another model of that same Connection (OpenRouter and a local model server serve several families). After a model refuses, as before, a model from another Connection answers when one is connected. A person who signed in with a ChatGPT plan, or who has one key, gets that Connection's own models for every Role it can fill. The reason is that the common user has one provider and would not add a key, and a mode that uses a provider should use only that provider's models. What is lost: with two or more Connections, Automatic no longer gives the cross-family check by itself, and shows the warning when the check shares the writer's family. When a model refuses, the person's text goes to a second Connection when one is connected. A person gets the check back by picking a verifier from another family in the Roles table, or a named Preset such as Best quality or Balanced, which still mix Connections and keep this rule.

## Consequences

- A preset whose writer and verifier share a family shows a warning; the Fully local preset pairs different open-model families for the same reason.
- The verifier prompt never receives the writer's chain of thought or draft notes.
