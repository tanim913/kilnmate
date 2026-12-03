import lottie, { type AnimationItem } from 'lottie-web/build/player/lottie_light';
import turnBeaconData from '../assets/lottie/turnBeacon.json';
import captureBurstData from '../assets/lottie/captureBurst.json';

export class LottieMotionLayer {
  private readonly beaconAnim: AnimationItem;
  private readonly burstAnim: AnimationItem;

  constructor(beaconContainer: HTMLElement, burstContainer: HTMLElement) {
    this.beaconAnim = lottie.loadAnimation({
      container: beaconContainer,
      renderer: 'svg',
      loop: true,
      autoplay: true,
      animationData: turnBeaconData,
    });

    this.burstAnim = lottie.loadAnimation({
      container: burstContainer,
      renderer: 'svg',
      loop: false,
      autoplay: false,
      animationData: captureBurstData,
    });
  }

  setThinking(thinking: boolean, inCheck: boolean): void {
    if (inCheck) {
      this.beaconAnim.setSpeed(2.2);
    } else if (thinking) {
      this.beaconAnim.setSpeed(1.65);
    } else {
      this.beaconAnim.setSpeed(0.95);
    }
  }

  triggerBurst(): void {
    this.burstAnim.goToAndPlay(0, true);
  }

  dispose(): void {
    this.beaconAnim.destroy();
    this.burstAnim.destroy();
  }
}
