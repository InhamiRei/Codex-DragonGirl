import { EYE_ARTWORK } from '../shared/gaze.js';

// 梵·醺儿睁眼原画的逐列标定。四列依次为横坐标、睫毛上沿、睫毛下沿和虹膜下沿。
// 两眼的高度和倾斜角不同，螺旋纹始终从用户确认的原图采样。
const EYES = [
  {
    open: [
      [360,681,687,687], [365,674,692,692], [372,668,694,694], [386,660,689,689],
      [400,655,683,683], [402,654,682,735], [407,652,680,759], [414,650,678,774],
      [428,646,675,790], [442,643,671,800], [456,640,668,808], [470,638,666,812],
      [484,636,664,815], [498,634,663,813], [512,634,661,810], [526,634,661,805],
      [540,634,661,796], [554,635,661,781], [561,637,661,771], [568,639,660,758],
      [573,645,658,739], [575,651,656,724],
    ],
    closed: [
      [400,727,731], [404,723,740], [415,728,750], [434,736,759], [456,741,764],
      [480,743,766], [504,741,764], [526,736,759], [546,728,750], [560,720,739],
      [567,718,729], [569,722,725],
    ],
    // 只补齐睫毛下方被遮住的刘海和脸线，外侧粉发、眉毛和腮红仍使用底图。
    mask: 'M352 672 Q405 641 461 634 Q546 622 581 637 L582 715 C584 775 544 822 488 822 C413 822 391 765 389 730 L380 726 L354 699Z',
    fringe: 'M347 661 Q380 674 399 655 Q407 660 416 658 L414 649 L435 658 Q467 660 501 653 Q530 659 561 653 Q570 655 592 654 V609 H347Z',
    strands: 'M383 624 Q385 647 399 655 M409 620 Q411 643 415 653 M416 620 Q421 641 435 658 M495 620 Q499 640 501 653 M553 620 Q557 641 561 653 M555 619 Q565 646 576 654',
    edge: 'M396 655 Q385 691 384 736',
  },
  {
    open: [
      [729,662,668,747], [733,656,672,772], [740,652,675,791], [747,651,676,803],
      [761,650,677,819], [775,651,678,828], [789,652,680,835], [803,654,681,840],
      [817,656,684,842], [831,660,687,841], [845,663,691,839], [859,667,695,834],
      [873,671,700,826], [887,676,705,815], [901,682,712,798], [908,684,715,785],
      [915,687,717,761], [917,688,718,742], [919,689,720,720], [936,698,727,727],
      [950,706,735,735], [957,710,736,736], [964,716,732,732], [968,722,728,728],
    ],
    closed: [
      [741,733,737], [744,730,746], [753,734,758], [770,745,769], [790,754,778],
      [814,761,784], [838,763,786], [862,762,784], [887,757,779], [904,751,771],
      [913,751,765], [916,755,760],
    ],
    mask: 'M721 651 Q777 637 859 657 Q944 688 976 713 Q986 753 952 747 L934 779 C920 816 881 849 821 849 C754 849 713 797 722 713Z',
    fringe: 'M710 656 Q740 659 748 636 L751 656 Q768 660 782 656 Q811 660 850 659 L849 666 Q873 668 885 622 V605 H710Z M926 666 Q940 718 937 765 L998 773 V666Z',
    strands: 'M760 622 L751 656 M792 623 L782 656 M860 623 L850 659 M973 656 Q963 709 939 764',
    edge: 'M927 677 Q942 726 935 773 Q933 785 927 795',
  },
];

// 眼部底色按刘海的暖色投影渐变，防止借用白发眼睑时闪出白边。
function paintCleanEye(ctx, eye) {
  ctx.save();
  const mask = new Path2D(eye.mask);
  ctx.clip(mask);
  const skin = ctx.createLinearGradient(0, 653, 0, 845);
  skin.addColorStop(0, '#ffe1da');
  skin.addColorStop(.22, '#fdefe6');
  skin.addColorStop(1, '#fcebe4');
  ctx.fillStyle = skin;
  ctx.fillRect(300, 610, 700, 260);
  ctx.lineWidth = 9;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#15132b';
  ctx.stroke(new Path2D(eye.edge));
  const hair = new Path2D(eye.fringe);
  const pink = ctx.createLinearGradient(0, 628, 0, 722);
  pink.addColorStop(0, '#fbb2c4');
  pink.addColorStop(.5, '#ffbecd');
  pink.addColorStop(1, '#ec9ab2');
  ctx.fillStyle = pink;
  ctx.strokeStyle = '#562d47';
  ctx.lineWidth = 4;
  ctx.fill(hair);
  ctx.stroke(hair);
  ctx.stroke(new Path2D(eye.strands));
  // 沿轮廓往内羽化三像素，保留发丝和脸线原画的抗锯齿。
  ctx.globalCompositeOperation = 'destination-out';
  for (const size of [7, 5, 3, 1]) {
    ctx.lineWidth = size;
    ctx.globalAlpha = 1 / (1 + size / 2);
    ctx.stroke(mask);
  }
  ctx.restore();
}

// 闭眼笔画和变形采样共用同一条轮廓，两端逐渐收细。
function paintLash(ctx, columns) {
  ctx.beginPath();
  for (const [x, top] of columns) ctx.lineTo(x, top);
  for (const [x, , bottom] of columns.toReversed()) ctx.lineTo(x, bottom);
  ctx.closePath();
  ctx.fillStyle = '#11112e';
  ctx.fill();
}

// 仅桌宠和动作预览在解码时构造一次。沿用龙娘的视线、眨眼、闭眼祈祷和表情通道。
export function cosplayEyelids() {
  const { width, height } = EYE_ARTWORK;
  const whiteBlinkClean = new OffscreenCanvas(width, height);
  const whiteBlink = new OffscreenCanvas(width, height);
  const clean = whiteBlinkClean.getContext('2d');
  const shut = whiteBlink.getContext('2d');
  for (const eye of EYES) paintCleanEye(clean, eye);
  shut.drawImage(whiteBlinkClean, 0, 0);
  for (const eye of EYES) paintLash(shut, eye.closed);
  return { whiteBlinkClean, whiteBlink, whiteBlinkShape: EYES };
}
