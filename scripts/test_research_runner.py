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


if __name__ == "__main__":
    unittest.main()
