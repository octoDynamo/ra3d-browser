// The ground far below the map: a faint grid. Without it, nothing would show that an empty part
// of the map is moving. One square is drawn here, once, and CSS repeats it.

export const TILE = 80; // px, the size of a square
const SHARP = 2; // drawn larger than needed, so that it still looks right when magnified

export async function paintGround(ground) {
  const square = new OffscreenCanvas(TILE * SHARP, TILE * SHARP);
  const pen = square.getContext('2d');
  pen.scale(SHARP, SHARP);
  pen.fillStyle = 'rgb(154 107 255 / 9%)';
  pen.fillRect(0, 0, TILE, 1);
  pen.fillRect(0, 1, 1, TILE);
  pen.fillStyle = 'rgb(170 190 255 / 30%)'; // a brighter point where two lines cross
  pen.fillRect(0, 0, 1.5, 1.5);
  ground.style.backgroundImage = `url(${URL.createObjectURL(await square.convertToBlob())})`;
}
