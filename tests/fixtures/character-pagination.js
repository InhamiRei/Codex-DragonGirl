// 从单图示例构造多页分类。两组画风数量不同，切换系列会改变可见选项。
export function pagedCharacter(sample) {
  const files = new Map(sample.files);
  const manifest = JSON.parse(files.get('manifest.json'));
  manifest.id = 'example.paged';
  manifest.name = '分页示例';
  const choices = (count, prefix) => Array.from({ length: count }, (_, index) => ({
    id: prefix + index, name: '选项 ' + (index + 1),
  }));
  manifest.character.slots = {
    preset: { label: '系列', choices: choices(7, 'series') },
    style: { label: '画风', choices: [
      ...choices(15, 'style').map(item => ({ ...item, when: { preset: 'series0' } })),
      { id: 'plain', name: '原版', when: { preset: 'series6' } },
    ] },
    hair: { label: '发型', choices: choices(12, 'hair') },
  };
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  return files;
}
