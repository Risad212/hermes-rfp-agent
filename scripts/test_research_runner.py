import os, sys, unittest
sys.path.insert(0, os.path.dirname(__file__))
import research_runner as r


class ExtractJson(unittest.TestCase):
    def test_fenced_block(self):
        self.assertEqual(r.extract_json('intro\n```json\n{"agencies": [{"name": "A"}]}\n```\n')["agencies"][0]["name"], "A")

    def test_prefers_last_fenced_block(self):
        text = '```json\n{"agencies": [{"name": "old"}]}\n```\nfinal:\n```json\n{"agencies": [{"name": "new"}]}\n```'
        self.assertEqual(r.extract_json(text)["agencies"][0]["name"], "new")

    def test_bare_json_and_prose(self):
        self.assertEqual(r.extract_json('Here you go {"agencies": [], "limitations": ["x"]} thanks')["limitations"], ["x"])

    def test_rejects_garbage(self):
        for bad in ["", "no json here", '{"agencies": "nope"}', "```json\n{broken\n```"]:
            with self.assertRaises(ValueError):
                r.extract_json(bad)


class StreamJson(unittest.TestCase):
    def test_last_result_event(self):
        text = "\n".join([
            '{"type": "system", "subtype": "init", "model": "m"}',
            '{"type": "text", "text": "hello"}',
            '{"type": "result", "exit_code": 0, "text": "```json\\n{\\"agencies\\": []}\\n```"}',
        ])
        self.assertEqual(r.last_result_event(text)["exit_code"], 0)

    def test_failure_detail_uses_envelope_error(self):
        text = '{"type": "result", "exit_code": 1, "text": "", "error": "HTTP 429 rate limited"}'
        message = r.failure_detail("failure", text, "session_id: local-x")
        self.assertIn("exit_code=1", message)
        self.assertIn("HTTP 429", message)

    def test_failure_detail_falls_back_to_stdout(self):
        message = r.failure_detail("failure", "Provider error: insufficient credits", "")
        self.assertIn("insufficient credits", message)


if __name__ == "__main__":
    unittest.main()
