'use strict';

// 고른 분위기와 글꼴처럼 실행 중에 정해지는 터미널 색을 칠한다. 화면 테마를 따라가는 색은 style.css 변수로 쓴다
const terminalStyle = (element, properties) => Object.assign(element.style, properties);
