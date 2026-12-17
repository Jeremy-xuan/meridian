"""group_extractor 的单元测试：解析、时间规范、重试、过期丢弃计数，以及新「待办」口径的提示词边界。

真正调用模型的部分换成一个假的 call_model，验证给模型的提示词讲清新口径与真实正反例。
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

    def test_prompt_defines_todo_not_schedule_with_real_examples(self):
        """新口径：只认截止前要交付/办理的事；当天上课/集合/运动/讨论/考试等日程一律不算。"""
        self.fake("[]")
        gx.extract([msg("m1", "随便说点什么")], {"m1"}, ["全体通用", "AP物理C"], NOW, group_name="世界名校组")
        prompt = self.calls[-1]
        # 必须同时满足的三条（对象 / 交付办理动作 / 明确或可换算的截止）
        for phrase in ("全班/所在群全体成员", "明确的班级课程/学习群体", "交付或办理",
                       "明确或可换算的截止", "今天/今晚/今天内"):
            self.assertIn(phrase, prompt)
        # 明确排除的日程/个人事务/无截止/一次性活动
        for phrase in ("上课", "集合", "讨论", "运动", "社团活动", "出勤", "请假", "报备",
                       "考试/模考", "讲座", "只对个别人", "没有明确截止", "拿不准就不要提取",
                       "有需求的同学", "自愿"):
            self.assertIn(phrase, prompt)
        # 线上 10 条里的 4 条正例（含两条边界正例）与 6 条误报都作为 few-shot 写进去了
        for phrase in ("周六写一篇有行动体悟的总结", "战国策课程的同学", "提交到文件夹",
                       "昨天没看到采购消息的现在补一下", "表情接龙", "上周包子馒头/上次采购的价格", "今天内转给我"):
            self.assertIn(phrase, prompt)
        for phrase in ("下午4:30参加运动", "9:15到教室集合", "小教室上课（或去寝室）",
                       "托福模考练习 15:00~16:30", "在318上课，带电脑手机iPad",
                       "到教室讨论商业中心被警察问询及应对"):
            self.assertIn(phrase, prompt)
        # 固定重复作业也收：按最近应交日的 23:59 建一条
        self.assertIn("周二四六写与神对话日记", prompt)
        self.assertIn("最近一个应交日", prompt)
        # 同一天多件事不要互相借用截止
        self.assertIn("不要合并", prompt)
        # 群名作为上下文传给模型
        self.assertIn("世界名校组", prompt)
        # 仍然不要模型输出 confidence（上一版特意去掉的）
        self.assertNotIn("confidence", prompt)
        self.assertNotIn("把握", prompt)

    def test_existing_open_tasks_go_into_prompt_for_model_dedup(self):
        """12-17 线上：催交消息被当成新待办（#31「填写美本和英本选校名单」/#32「填写美本/英本选校名单」）。
        去重交给模型：把还没截止的待办列进提示词，让它判断新消息是不是其中某一件。"""
        self.fake("[]")
        existing = [{"id": 31, "title": "填写美本和英本选校名单", "due_at": "2026-12-17T23:59"}]
        gx.extract([msg("m2", "选校还有没有填的同学，记得今天填一下哦。@所有人", sender="过俊杰")], {"m2"},
                   ["全体通用"], NOW, existing=existing)
        prompt = self.calls[-1]
        self.assertIn("[#31] 2026-12-17 23:59 填写美本和英本选校名单", prompt)
        for phrase in ("催交", "再提醒一次", "不要再输出", "下一次"):
            self.assertIn(phrase, prompt)
        gx.extract([msg("m1", "x")], {"m1"}, ["全体通用"], NOW)
        self.assertIn("（目前没有）", self.calls[-1])

    def test_extract_stats_counts_expired_items(self):
        self.fake(json.dumps([
            {"title": "有效作业", "due_at": "2026-12-15T20:00", "reason": "全班作业"},
            {"title": "过期作业", "due_at": "2026-12-13T09:00", "reason": "已过截止"},
        ], ensure_ascii=False))
        stats = {}
        out = gx.extract([msg("m1", "@所有人 交作业，明晚8点前")], {"m1"}, ["全体通用"], NOW, stats=stats)
        self.assertEqual([it["title"] for it in out], ["有效作业"])
        self.assertEqual(stats, {"extracted": 1, "expired": 1})


if __name__ == "__main__":
    unittest.main()
