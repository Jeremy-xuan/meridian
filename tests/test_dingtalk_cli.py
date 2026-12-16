"""dingtalk_cli 的解析测试：sender 是字符串 / 对象时都要拿到真实的发送人名字（白名单的前提）。"""
import unittest

from dingtalk_cli import Dws


class SenderNameParsingTest(unittest.TestCase):
    def read(self, messages):
        dws = Dws()
        dws.run = lambda *args, **kwargs: {"messages": messages}  # 不调用真实 dws
        return dws.read_group("g-test", "2026-12-13T00:00:00+08:00")

    def test_sender_as_string(self):
        msgs = self.read([
            {"messageId": "m1", "sender": "过俊杰", "senderId": "u-guo", "text": "hi", "createTime": "2026-12-15 09:59:33"},
        ])
        self.assertEqual(msgs[0].sender_name, "过俊杰")
        self.assertEqual(msgs[0].sender_id, "u-guo")
        self.assertEqual(msgs[0].msg_id, "m1")

    def test_sender_as_object_with_name(self):
        msgs = self.read([
            {"messageId": "m2", "sender": {"name": "过俊杰"}, "senderId": "u-guo", "text": "hi",
             "createTime": "2026-12-15 09:59:33"},
            {"messageId": "m3", "sender": {"senderNick": "李同学"}, "senderId": "u-li", "text": "hi",
             "createTime": "2026-12-15 09:59:33"},
            {"messageId": "m4", "sender": {"nickname": "王同学", "id": "u-wang"}, "senderId": "u-wang", "text": "hi",
             "createTime": "2026-12-15 09:59:33"},
            {"messageId": "m5", "sender": {"user": {"name": "赵同学"}}, "senderId": "u-zhao", "text": "hi",
             "createTime": "2026-12-15 09:59:33"},
        ])
        self.assertEqual([m.sender_name for m in msgs], ["过俊杰", "李同学", "王同学", "赵同学"])

    def test_sender_name_and_nick_take_precedence(self):
        msgs = self.read([
            {"messageId": "m6", "sender": {"name": "忽略"}, "senderName": "优先", "senderNick": "次选",
             "senderId": "u", "text": "hi", "createTime": "2026-12-15 09:59:33"},
            {"messageId": "m7", "senderId": "u", "text": "hi", "createTime": "2026-12-15 09:59:33"},
        ])
        self.assertEqual(msgs[0].sender_name, "优先")
        self.assertEqual(msgs[1].sender_name, "钉钉群成员")  # 取不到名字时的旧默认值

    def test_dict_sender_never_stringifies_to_python_dict(self):
        msgs = self.read([
            {"messageId": "m8", "sender": {"name": "过俊杰"}, "text": "x", "createTime": "2026-12-15 09:59:33"},
        ])
        self.assertNotIn("{", msgs[0].sender_name)
        self.assertNotIn("'name'", msgs[0].sender_name)


if __name__ == "__main__":
    unittest.main()
