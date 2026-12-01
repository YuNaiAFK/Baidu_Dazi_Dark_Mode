#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""dumate-patch · 给百度搭子（DuMate）入口 HTML 打一个等长深色补丁

原理：asar 里每个文件是「偏移 + 长度」记录在头部 JSON 里的连续数据块。
      只要把 frontend/index.html 的**内容替换成等长内容**，头部 JSON、后续
      所有文件的偏移全部不变 —— asar 结构完全不受影响，不需要重打包 105 MB。

做法：
      1. 备份 app.asar → app.asar.dumate-backup（只备份一次，回滚用）
      2. 读出原 index.html，去掉 HTML 注释、压缩空白，腾出空间
      3. 在 </head> 前插入一行 <script src="file:///安装目录/resources/dumate-dark.js">
      4. 补齐空格到与原来**字节数完全相同**，原地覆盖
      5. 把 dumate-dark.js 复制到 resources/ 下（asar 外面，随时可删）

用法：
      python patch-index.py                 # 检查 + 打补丁
      python patch-index.py --check         # 只看能不能打，不动文件
      python patch-index.py --restore       # 从备份还原
      python patch-index.py --asar <路径>   # 指定 asar（测试用）
"""

import argparse
import json
import os
import re
import shutil
import struct
import sys

DEFAULT_ASAR = r'E:\App\BaiduDazi\DuMate\resources\app.asar'
HERE = os.path.dirname(os.path.abspath(__file__))


def _fix_console_encoding():
    """把输出编码对齐控制台代码页，避免中文在 GBK 控制台抛 UnicodeEncodeError"""
    try:
        import ctypes
        cp = ctypes.windll.kernel32.GetConsoleOutputCP()
        if cp:
            sys.stdout.reconfigure(encoding='cp%d' % cp, errors='replace')
            sys.stderr.reconfigure(encoding='cp%d' % cp, errors='replace')
            return
    except Exception:
        pass
    try:
        sys.stdout.reconfigure(errors='replace')
    except Exception:
        pass


_fix_console_encoding()

SRC_JS = os.path.join(HERE, 'dumate-dark.js')
MARK = 'dumate-dark.js'


# ------------------------------------------------------------------ 工具

def is_running():
    try:
        out = os.popen('tasklist /fi "imagename eq DuMate.exe" 2>nul').read()
        return 'DuMate.exe' in out
    except Exception:
        return False


def read_header(f):
    f.seek(0)
    h = f.read(16)
    if len(h) < 16:
        raise RuntimeError('不是有效的 asar：文件头太短')
    json_len = struct.unpack('<I', h[12:16])[0]
    raw = f.read(json_len)
    header = json.loads(raw)
    return header, json_len


def locate_data_start(f, header, json_len):
    """数据区起点：用 package.json 反解，避免不同打包器的偏移差异"""
    node = header.get('files', {}).get('package.json')
    if node is None:
        raise RuntimeError('asar 头部里找不到 package.json，无法定位数据区')
    off = int(node['offset'])
    size = int(node['size'])
    for base in (16 + json_len, 16 + json_len + 2, 16 + json_len + 4, 16 + json_len - 2):
        try:
            f.seek(base + off)
            json.loads(f.read(size).decode('utf-8-sig'))
            return base
        except Exception:
            continue
    raise RuntimeError('无法定位 asar 数据区起点')


def get_node(header, path_parts):
    node = {'files': header['files']}
    for part in path_parts:
        node = node['files'][part]
    return node


# ------------------------------------------------------------------ 内容

def squeeze(html):
    """去掉注释与多余空白，给插入的 script 腾字节"""
    html = re.sub(r'<!--.*?-->', '', html, flags=re.S)
    html = re.sub(r'>\s+<', '><', html)
    html = re.sub(r'[ \t]{2,}', ' ', html)
    html = re.sub(r'\s*\n\s*', '', html)
    return html.strip()


def build_payload(original, script_src, size):
    """返回恰好 size 字节的新 HTML（不足补空格），超了就抛错"""
    squeezed = squeeze(original)
    if '</head>' not in squeezed:
        raise RuntimeError('原 index.html 里没有 </head>，不敢动')
    tag = '<script src="%s"></script>' % script_src
    injected = squeezed.replace('</head>', tag + '</head>', 1)
    raw = injected.encode('utf-8')
    if len(raw) > size:
        raise RuntimeError(
            '压缩后仍超出原大小：需要 %d 字节，只有 %d 字节。' % (len(raw), size))
    return raw + b' ' * (size - len(raw))


# ------------------------------------------------------------------ 主流程

def do_patch(asar, check_only=False, force=False):
    backup = asar + '.dumate-backup'
    resources = os.path.dirname(asar)
    script_dst = os.path.join(resources, 'dumate-dark.js')
    script_src_uri = 'file:///' + script_dst.replace('\\', '/')

    if not os.path.isfile(asar):
        print('[!] 找不到 app.asar：%s' % asar)
        return 2
    if not os.path.isfile(SRC_JS):
        print('[!] 同目录下缺少 dumate-dark.js，无法打补丁')
        return 2

    size_total = os.path.getsize(asar)
    with open(asar, 'rb') as f:
        header, json_len = read_header(f)
        base = locate_data_start(f, header, json_len)
        node = get_node(header, ['frontend', 'index.html'])
        off, size = int(node['offset']), int(node['size'])
        f.seek(base + off)
        original = f.read(size).decode('utf-8', 'replace')

    print('[i] asar 大小 %d 字节；数据区起点 %d' % (size_total, base))
    print('[i] frontend/index.html：offset=%d size=%d' % (off, size))
    if MARK in original:
        print('[=] 已经打过补丁了（index.html 里已有 %s 引用），无需重复操作' % MARK)
        _copy_script(SRC_JS, script_dst)
        return 0

    payload = build_payload(original, script_src_uri, size)
    print('[i] 压缩后占用 %d / %d 字节，剩余用空格补齐' % (len(payload.rstrip(b' ')), size))
    print('[i] 注入引用：%s' % script_src_uri)

    if check_only:
        print('[✓] 检查通过：可以打补丁（--check 模式，未写入任何文件）')
        return 0

    if not force and is_running():
        print('[!] 搭子正在运行。请先完全退出（含托盘），再重新执行本脚本。')
        return 3

    if not os.path.isfile(backup):
        print('[i] 备份 app.asar → %s' % os.path.basename(backup))
        shutil.copy2(asar, backup)
    else:
        print('[i] 备份已存在，跳过：%s' % os.path.basename(backup))

    with open(asar, 'r+b') as f:
        f.seek(base + off)
        f.write(payload)
        f.flush()
        os.fsync(f.fileno())

    # 打完立刻回读校验：长度必须没变、内容必须含注入行
    with open(asar, 'rb') as f:
        header2, json_len2 = read_header(f)
        base2 = locate_data_start(f, header2, json_len2)
        node2 = get_node(header2, ['frontend', 'index.html'])
        if int(node2['size']) != size or base2 != base:
            print('[!] 校验失败：结构发生变化，正在回滚')
            shutil.copy2(backup, asar)
            return 4
        f.seek(base2 + int(node2['offset']))
        again = f.read(size)
        if MARK not in again.decode('utf-8', 'replace'):
            print('[!] 校验失败：回读内容里没有注入标记，正在回滚')
            shutil.copy2(backup, asar)
            return 4
    if os.path.getsize(asar) != size_total:
        print('[!] asar 总大小发生变化，正在回滚')
        shutil.copy2(backup, asar)
        return 4

    _copy_script(SRC_JS, script_dst)
    print('[✓] 补丁完成，asar 结构未变（总大小 %d 字节）。' % size_total)
    print('    重启搭子后，右下角应出现 ☀ 按钮；关掉它或执行 restore 即可恢复。')
    return 0


def _copy_script(src, dst):
    try:
        shutil.copy2(src, dst)
        print('[i] 已放置脚本：%s' % dst)
    except Exception as e:
        print('[!] 放置 dumate-dark.js 失败：%s' % e)


def do_restore(asar):
    backup = asar + '.dumate-backup'
    if not os.path.isfile(backup):
        print('[!] 没找到备份 %s，无法还原' % os.path.basename(backup))
        return 2
    if is_running():
        print('[!] 搭子正在运行，请先完全退出再还原。')
        return 3
    shutil.copy2(backup, asar)
    script_dst = os.path.join(os.path.dirname(asar), 'dumate-dark.js')
    if os.path.isfile(script_dst):
        try:
            os.rename(script_dst, script_dst + '.off')
            print('[i] 脚本已改名为 dumate-dark.js.off（不删，先留着）')
        except Exception:
            pass
    print('[✓] 已从备份还原 app.asar')
    return 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--asar', default=DEFAULT_ASAR)
    ap.add_argument('--check', action='store_true', help='只检查，不写文件')
    ap.add_argument('--restore', action='store_true', help='从备份还原')
    ap.add_argument('--force', action='store_true',
                    help='跳过「应用正在运行」检查（仅测试用）')
    args = ap.parse_args()
    if args.restore:
        return do_restore(args.asar)
    return do_patch(args.asar, check_only=args.check, force=args.force)


if __name__ == '__main__':
    sys.exit(main())