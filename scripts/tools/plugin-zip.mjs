import { crc32, deflateRawSync } from 'node:zlib';

// 构建和验收共用确定性 ZIP 编码，所有平台使用相同条目，不依赖系统压缩工具。
export function pluginZip(files, prefix = '') {
  const data = [],
    index = [];
  let offset = 0;
  for (const [name, body] of files) {
    if (offset > 0xffffffff || index.length >= 65535) throw Error('ZIP 过大');
    const text = Buffer.from(prefix + name),
      content = Buffer.from(body),
      packed = deflateRawSync(content);
    const local = Buffer.alloc(30),
      entry = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(2048, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(content), 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(text.length, 26);
    entry.writeUInt32LE(0x02014b50);
    local.copy(entry, 6, 4);
    entry.writeUInt32LE(offset, 42);
    data.push(local, text, packed);
    index.push(entry, text);
    offset += local.length + text.length + packed.length;
  }
  const end = Buffer.alloc(22),
    directory = Buffer.concat(index);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(index.length / 2, 8);
  end.writeUInt16LE(index.length / 2, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...data, directory, end]);
}
