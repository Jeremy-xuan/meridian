"""group_senders 的单元测试：白名单解析、名字归一、空/坏配置 fail-closed、按 id 匹配。"""
import unittest

from group_senders import normalize_person, parse_group_names, parse_sender_rules


class GroupSendersTest(unittest.TestCase):
    def test_unset_means_no_restriction(self):
        for raw in (None, "", "   ", ",,,"):
            rules = parse_sender_rules(raw)
            self.assertEqual(rules.groups, {})
            self.assertFalse(rules.restricted("g1"))
            self.assertTrue(rules.allows("g1", "任何人"))

    def test_simple_allowlist_and_other_groups_unrestricted(self):
        rules = parse_sender_rules("cidAAA==:过俊杰")
        self.assertTrue(rules.restricted("cidAAA=="))
        self.assertTrue(rules.allows("cidAAA==", "过俊杰"))
        self.assertFalse(rules.allows("cidAAA==", "李同学"))
        self.assertFalse(rules.allows("cidAAA==", ""))
        self.assertFalse(rules.restricted("cidBBB=="))
        self.assertTrue(rules.allows("cidBBB==", "李同学"))
        self.assertEqual(rules.warnings, ())

    def test_name_normalization_handles_spaces_fullwidth_and_case(self):
        # 配置里带空格/全角字符也要对得上真实发送人名字
        self.assertEqual(normalize_person(" 过 俊 杰 "), "过俊杰")
        self.assertEqual(normalize_person("过\u3000俊杰"), "过俊杰")
        self.assertEqual(normalize_person("过俊杰"), normalize_person("过俊杰"))  # 全半角保留
        rules = parse_sender_rules("g1: 过　俊杰 | KATE")
        self.assertTrue(rules.allows("g1", "过俊杰"))
        self.assertTrue(rules.allows("g1", "过 俊 杰"))
        self.assertTrue(rules.allows("g1", "kate"))
        self.assertTrue(rules.allows("g1", "KATE"))
        self.assertFalse(rules.allows("g1", "Kathy"))

    def test_multiple_groups_and_separators(self):
        # 中文逗号/分号/换行分隔多个群；发送人之间用 | 或 、
        rules = parse_sender_rules("g1:张三|李四；g2:王五、赵六\ng3:id:abc123|过俊杰")
        self.assertTrue(rules.allows("g1", "张三"))
        self.assertTrue(rules.allows("g1", "李四"))
        self.assertFalse(rules.allows("g1", "王五"))
        self.assertTrue(rules.allows("g2", "王五"))
        self.assertTrue(rules.allows("g2", "赵六"))
        self.assertTrue(rules.allows("g3", "任意名字", "abc123"))  # 按 senderId 匹配
        self.assertTrue(rules.allows("g3", "过俊杰", "unknown"))
        self.assertFalse(rules.allows("g3", "王五", "nope"))

    def test_empty_allowlist_for_a_group_blocks_everyone(self):
        rules = parse_sender_rules("g-block:,g-ok:张三")
        self.assertTrue(rules.restricted("g-block"))
        self.assertFalse(rules.allows("g-block", "张三"))
        self.assertFalse(rules.allows("g-block", "过俊杰", "some-id"))
        self.assertTrue(rules.warnings)  # 要打日志告警
        self.assertTrue(rules.allows("g-ok", "张三"))

    def test_malformed_entries_fail_closed_and_warn(self):
        # 没有冒号的条目：无法知道想限制哪个群，所有群一律不读取（宁可不收），并告警
        rules = parse_sender_rules("g-malformed")
        self.assertTrue(rules.fail_closed)
        self.assertFalse(rules.allows("g-malformed", "过俊杰"))
        self.assertFalse(rules.allows("other-group", "任何人"))
        self.assertTrue(rules.warnings)
        # 只有冒号没有群 id：同样全局 fail-closed + 告警，不能把其他群当“没配置”放行
        rules = parse_sender_rules(":张三,g-ok:张三")
        self.assertTrue(rules.fail_closed)
        self.assertEqual(list(rules.groups), ["g-ok"])
        self.assertFalse(rules.allows("g-ok", "张三"))
        self.assertTrue(rules.warnings)
        # 名单里只有空 token / 空 id：该群是合法配置但空名单 → 只屏蔽这个群，其他群不受影响
        rules = parse_sender_rules("g-empty:|、|id:")
        self.assertFalse(rules.fail_closed)
        self.assertTrue(rules.restricted("g-empty"))
        self.assertFalse(rules.allows("g-empty", "任何人"))
        self.assertTrue(rules.allows("other-group", "任何人"))
        self.assertTrue(rules.warnings)

    def test_same_group_entries_are_merged(self):
        rules = parse_sender_rules("g1:张三,g1:李四")
        self.assertTrue(rules.allows("g1", "张三"))
        self.assertTrue(rules.allows("g1", "李四"))
        self.assertFalse(rules.allows("g1", "王五"))

    def test_group_names_parser(self):
        names = parse_group_names("g1:世界名校组,g2:日记群,坏条目")
        self.assertEqual(names, {"g1": "世界名校组", "g2": "日记群"})
        self.assertEqual(parse_group_names(""), {})


if __name__ == "__main__":
    unittest.main()
