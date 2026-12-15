"""group_extractor 的单元测试：解析、时间规范、重试，以及"代码不拿规则二次否定 AI 的判断"。

真正调用模型的部分换成一个假的 call_model，验证给模型的提示词只讲判断标准、不带旧的一堆硬门槛。
"""
import json
import unittest
from datetime import datetime, timezone, timedelta
from types import SimpleNamespace

import group_extractor as gx

CN = timezone(timedelta(hours=8))
NOW = datetime(2026, 12, 14, 22, 0)


def msg(mid, text, sender="王老师", minutes_ago=5):
    base = int(datetime(2026, 12, 14, 21, 0, tzinfo=CN).timestamp() * 1000)
    return SimpleNamespace(msg_id=mid, text=text, sender_name=sender, created_ms=base - minutes_ago * 60000)


class GroupExtractorTest(unittest.TestCase):
    def setUp(self):
        self.calls = []
        self.orig = gx.call_model

    def tearDown(self):
        gx.call_model = self.orig

    def fake(self, *replies):
        it = iter(replies)

        def call(prompt):
            self.calls.append(prompt)
            try:
                return next(it)
            except StopIteration:
                return replies[-1]
        gx.call_model = call

    def test_to_stamp_accepts_common_formats(self):
        self.assertEqual(gx.to_stamp("2026-12-14T23:59"), "2026-12-14T23:59")
        self.assertEqual(gx.to_stamp("2026-12-14 23:59"), "2026-12-14T23:59")
        self.assertEqual(gx.to_stamp("2026-12-14 23:59:30"), "2026-12-14T23:59")
        self.assertEqual(gx.to_stamp("2026/12/14 8:05"), "2026-12-14T08:05")
        self.assertEqual(gx.to_stamp("2026-12-14"), "2026-12-14T23:59")
        self.assertEqual(gx.to_stamp("2026年12月14日 23:59"), "2026-12-14T23:59")
        self.assertIsNone(gx.to_stamp("明天"))
        self.assertIsNone(gx.to_stamp("2026-13-40T25:00"))

    def test_items_are_trusted_and_normalized(self):
        self.fake(json.dumps([
            {"title": "交报告", "due_at": "2026-12-15 20:00", "channel": "不存在的频道", "description": "交到学习通",
             "evidence": [1], "reason": "面向全体"},
            # 模型自己说把握 0.1、evidence 编号越界，也照样保存——这些不是代码该二次否决的理由
            {"title": "补报", "due_at": "2026-12-15", "confidence": 0.1, "evidence": [99], "reason": "也许算"},
            {"title": "过期的事", "due_at": "2026-12-13T09:00"},
        ], ensure_ascii=False))
        msgs = [msg("m1", "@所有人 交报告，明晚8点前"), msg("m2", "收到")]
        out = gx.extract(msgs, {"m1"}, ["全体通用", "AP物理C"], NOW)
        self.assertEqual([it["title"] for it in out], ["交报告", "补报"])
        self.assertEqual(out[0]["due_at"], "2026-12-15T20:00")
        self.assertEqual(out[0]["channel"], "全体通用")
        self.assertEqual(out[1]["due_at"], "2026-12-15T23:59")
        self.assertEqual(out[1]["confidence"], 0.1)
        self.assertIn("交报告", out[0]["description"])
        self.assertEqual(out[0]["reason"], "面向全体")
        prompt = self.calls[-1]
        self.assertIn("（新）", prompt)
        self.assertIn("现在是 2026-12-14 22:00", prompt)
        self.assertNotIn("confidence", prompt)
        self.assertNotIn("把握", prompt)

    def test_bad_json_is_retried_once_with_feedback(self):
        valid = json.dumps([{"title": "交报告", "due_at": "2026-12-15T20:00"}], ensure_ascii=False)
        self.fake("我觉得没有", "```json\n" + valid + "\n```")
        out = gx.extract([msg("m1", "交报告明晚8点")], {"m1"}, ["全体通用"], NOW)
        self.assertEqual(len(out), 1)
        self.assertEqual(len(self.calls), 2)
        self.assertIn("上一次的输出有问题", self.calls[1])

    def test_bad_json_raises_after_two_attempts(self):
        self.fake("不是 JSON")
        with self.assertRaises(RuntimeError):
            gx.extract([msg("m1", "x")], {"m1"}, ["全体通用"], NOW)
        self.assertEqual(len(self.calls), 2)

    def test_bad_due_at_asks_model_to_fix(self):
        bad = json.dumps([{"title": "交报告", "due_at": "明晚8点"}], ensure_ascii=False)
        good = json.dumps([{"title": "交报告", "due_at": "2026-12-15T20:00"}], ensure_ascii=False)
        self.fake(bad, good)
        out = gx.extract([msg("m1", "交报告明晚8点")], {"m1"}, ["全体通用"], NOW)
        self.assertEqual(out[0]["due_at"], "2026-12-15T20:00")
        self.assertIn("due_at 不是", self.calls[1])

    def test_bad_due_at_raises_after_two_attempts(self):
        bad = json.dumps([{"title": "交报告", "due_at": "明晚8点"}], ensure_ascii=False)
        self.fake(bad)
        with self.assertRaises(RuntimeError):
            gx.extract([msg("m1", "交报告明晚8点")], {"m1"}, ["全体通用"], NOW)

    def test_no_new_messages_means_no_model_call(self):
        self.fake("[]")
        self.assertEqual(gx.extract([msg("m1", "x")], set(), ["全体通用"], NOW), [])
        self.assertEqual(self.calls, [])

    def test_start_after_due_is_dropped_to_null(self):
        self.fake(json.dumps([{"title": "考试", "due_at": "2026-12-15T10:00", "start_at": "2026-12-15T12:00"}]))
        out = gx.extract([msg("m1", "考试")], {"m1"}, ["全体通用"], NOW)
        self.assertIsNone(out[0]["start_at"])


if __name__ == "__main__":
    unittest.main()
