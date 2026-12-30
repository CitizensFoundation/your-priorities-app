// These are individual declarations interpolated into a rule, not stylesheets.
import { css as declarations } from 'lit';

export const displayFlex = declarations`
  display: -ms-flexbox;
  display: -webkit-flex;
  display: flex;
`;

export const borderBox = declarations`
  box-sizing: border-box;
`;

export const displayInlineFlex = declarations`
  display: -ms-inline-flexbox;
  display: -webkit-inline-flex;
  display: inline-flex;
`;

export const horizontal = declarations`
  -ms-flex-direction: row;
  -webkit-flex-direction: row;
  flex-direction: row;
`;

export const vertical = declarations`
  -ms-flex-direction: column;
  -webkit-flex-direction: column;
  flex-direction: column;
`;

export const wrap = declarations`
  -ms-flex-wrap: wrap;
  -webkit-flex-wrap: wrap;
  flex-wrap: wrap;
`;

export const noWrap = declarations`
  -ms-flex-wrap: nowrap;
  -webkit-flex-wrap: nowrap;
  flex-wrap: nowrap;
`;

export const flexFactor = declarations`
  -ms-flex: 1 1 0.000000001px;
  -webkit-flex: 1;
  flex: 1;
  -webkit-flex-basis: 0.000000001px;
  flex-basis: 0.000000001px;
`;

export const flexFactorAuto = declarations`
  -ms-flex: 1 1 auto;
  -webkit-flex: 1 1 auto;
  flex: 1 1 auto;
`;

export const flexFactorNone = declarations`
  -ms-flex: 1 1 auto;
  -webkit-flex: 1 1 auto;
  flex: 1 1 auto;
`;

export const displayNone = declarations`
  display: none !important;
`;

export const flex2 = declarations`
  -ms-flex: 2;
  -webkit-flex: 2;
  flex: 2;
`;

export const flex3 = declarations`
  -ms-flex: 3;
  -webkit-flex: 3;
  flex: 3;
`;

export const flex4 = declarations`
  -ms-flex: 4;
  -webkit-flex: 4;
  flex: 4;
`;

export const flex5 = declarations`
  -ms-flex: 5;
  -webkit-flex: 5;
  flex: 5;
`;

export const flex6 = declarations`
  -ms-flex: 6;
  -webkit-flex: 6;
  flex: 6;
`;

export const flex7 = declarations`
  -ms-flex: 7;
  -webkit-flex: 7;
  flex: 7;
`;

export const flex8 = declarations`
  -ms-flex: 8;
  -webkit-flex: 8;
  flex: 8;
`;

export const flex9 = declarations`
  -ms-flex: 9;
  -webkit-flex: 9;
  flex: 9;
`;

export const flex10 = declarations`
  -ms-flex: 10;
  -webkit-flex: 10;
  flex: 10;
`;

export const flex11 = declarations`
  -ms-flex: 11;
  -webkit-flex: 11;
  flex: 11;
`;

export const flex12 = declarations`
  -ms-flex: 12;
  -webkit-flex: 12;
  flex: 12;
`;

export const horizontalReverse = declarations`
  -ms-flex-direction: row-reverse;
  -webkit-flex-direction: row-reverse;
  flex-direction: row-reverse;
`;

export const verticalReverse = declarations`
  -ms-flex-direction: column-reverse;
  -webkit-flex-direction: column-reverse;
  flex-direction: column-reverse;
`;

export const wrapReverse = declarations`
  -ms-flex-wrap: wrap-reverse;
  -webkit-flex-wrap: wrap-reverse;
  flex-wrap: wrap-reverse;
`;

export const displayBlock = declarations`
  display: block;
`;

export const invisible = declarations`
  visibility: hidden !important;
`;

export const relative = declarations`
  position: relative;
`;

export const fit = declarations`
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
`;

export const scroll = declarations`
  -webkit-overflow-scrolling: touch;
  overflow: auto;
`;

export const fixed = declarations`
  position: fixed;
`;

export const fixedTop = declarations`
  top: 0;
  left: 0;
  right: 0;
`;

export const fixedRight = declarations`
  top: 0;
  right: 0;
  bottom: 0;
`;

export const fixedLeft = declarations`
  top: 0;
  bottom: 0;
  left: 0;
`;

export const fixedBottom = declarations`
  right: 0;
  bottom: 0;
  left: 0;
`;

export const startAligned = declarations`
  -ms-flex-align: start;
  -webkit-align-items: flex-start;
  align-items: flex-start;
`;

export const centerAligned = declarations`
  -ms-flex-align: center;
  -webkit-align-items: center;
  align-items: center;
`;

export const endAligned = declarations`
  -ms-flex-align: end;
  -webkit-align-items: flex-end;
  align-items: flex-end;
`;

export const baseline = declarations`
  -ms-flex-align: baseline;
  -webkit-align-items: baseline;
  align-items: baseline;
`;

export const startJustified = declarations`
  -ms-flex-pack: start;
  -webkit-justify-content: flex-start;
  justify-content: flex-start;
`;

export const centerJustified = declarations`
  -ms-flex-pack: center;
  -webkit-justify-content: center;
  justify-content: center;
`;

export const endJustified = declarations`
  -ms-flex-pack: end;
  -webkit-justify-content: flex-end;
  justify-content: flex-end;
`;

export const aroundJustified = declarations`
  -ms-flex-pack: distribute;
  -webkit-justify-content: space-around;
  justify-content: space-around;
`;

export const justified = declarations`
  -ms-flex-pack: justify;
  -webkit-justify-content: space-between;
  justify-content: space-between;
`;

export const selfStart = declarations`
  -ms-align-self: flex-start;
  -webkit-align-self: flex-start;
  align-self: flex-start;
`;

export const selfCenter = declarations`
  -ms-align-self: center;
  -webkit-align-self: center;
  align-self: center;
`;

export const selfEnd = declarations`
  -ms-align-self: flex-end;
  -webkit-align-self: flex-end;
  align-self: flex-end;
`;

export const selfStretch = declarations`
  -ms-align-self: stretch;
  -webkit-align-self: stretch;
  align-self: stretch;
`;

export const selfBaseline = declarations`
  -ms-align-self: baseline;
  -webkit-align-self: baseline;
  align-self: baseline;
`;

export const startAlignedContent = declarations`
  -ms-flex-line-pack: start; /* IE10 */
  -ms-align-content: flex-start;
  -webkit-align-content: flex-start;
  align-content: flex-start;
`;

export const endAlignedContent = declarations`
  -ms-flex-line-pack: end; /* IE10 */
  -ms-align-content: flex-end;
  -webkit-align-content: flex-end;
  align-content: flex-end;
`;

export const centerAlignedContent = declarations`
  -ms-flex-line-pack: center; /* IE10 */
  -ms-align-content: center;
  -webkit-align-content: center;
  align-content: center;
`;

export const beteweenAlignedContent = declarations`
  -ms-flex-line-pack: justify; /* IE10 */
  -ms-align-content: space-between;
  -webkit-align-content: space-between;
  align-content: space-between;
`;

export const aroundAlignedContent = declarations`
  -ms-flex-line-pack: distribute; /* IE10 */
  -ms-align-content: space-around;
  -webkit-align-content: space-around;
  align-content: space-around;
`;