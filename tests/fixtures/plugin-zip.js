import { crc32, deflateRawSync } from 'node:zlib';

// 测试夹具在内存中构造最小 ZIP，所有平台使用相同条目，不依赖系统压缩工具。
export function pluginZip(files, prefix = '') {
  const data = [],
    index = [];
  let offset = 0;
  for (const [name, body] of files) {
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

// 将官方示例改成独立的测试作者包，用来测试身份、版本和更新。
export function communityFiles(pkg, version = '1.0.0') {
  const files = new Map(pkg.files);
  files.set(
    'manifest.json',
    Buffer.from(JSON.stringify({ ...pkg.manifest, id: 'sample.break', name: '活动一下', version }))
  );
  return files;
}
