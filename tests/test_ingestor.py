"""钉钉消息解析规则引擎的回归测试（只用标准库）：python -m unittest discover -s tests"""
import sys
import unittest
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from ingestor import parse_with_rules  # noqa: E402

NOW = datetime(2026, 12, 14, 10, 0)  # 周一上午
CHANNELS = ["全体通用", "美本申请", "AP微积分BC", "AP物理C", "AP宏观经济", "英语文学"]


def parse(text):
    return parse_with_rules(text, CHANNELS, now=NOW)


class RuleParserTest(unittest.TestCase):
    def test_chatter_is_ignored(self):
        for text in ["收到", "好的", "这周末有空一起打球吗"]:
            self.assertEqual(parse(text), [], text)

    def test_weekday_deadline_with_evening_hour(self):
        (item,) = parse("王老师：物理实验报告本周五晚8点前交到学习通")
        self.assertEqual(item["due_at"], "2026-12-18T20:00")
        self.assertEqual(item["channel"], "AP物理C")
        self.assertIsNone(item["start_at"])

    def test_tomorrow_without_time_defaults_to_end_of_day(self):
        (item,) = parse("微积分 quiz 明天第三节课，范围 10.1-10.4")
        self.assertEqual(item["due_at"], "2026-12-15T23:59")
        self.assertEqual(item["channel"], "AP微积分BC")

    def test_time_range(self):
        (item,) = parse("周日下午2点到4点在 301 模考，带好计算器")
        self.assertEqual((item["start_at"], item["due_at"]), ("2026-12-20T14:00", "2026-12-20T16:00"))

    def test_explicit_date_and_high_priority(self):
        (item,) = parse("12月20日17:00 前提交 Common App 文书终稿")
        self.assertEqual(item["due_at"], "2026-12-20T17:00")
        self.assertEqual(item["channel"], "美本申请")
        self.assertEqual(item["priority"], "high")

    def test_next_week(self):
        (item,) = parse("大家记得下周三之前把推荐信 brag sheet 发给班主任")
        self.assertEqual(item["due_at"], "2026-12-23T23:59")


if __name__ == "__main__":
    unittest.main()
