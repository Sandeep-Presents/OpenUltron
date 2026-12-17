package expo.modules.phonecare

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

/** When Ultron looks for its name in the sound, and when it rests. */
class GateTest {
  private val dice = Random(1)
  private fun noise(loud: Float) = FloatArray(1600) { (dice.nextFloat() * 2 - 1) * loud * 1.73f }
  private fun Gate.run(loud: Float, blocks: Int) = (1..blocks).count { open(noise(loud)) }

  @Test fun `a quiet room needs no work`() {
    val gate = Gate()
    gate.run(.0005f, 20)
    assertTrue(gate.run(.0005f, 100) == 0)
  }
  @Test fun `it gets used to a fan and still hears someone`() {
    val gate = Gate()
    gate.run(.01f, 300)
    assertTrue(gate.run(.01f, 100) == 0)
    assertTrue(gate.open(noise(.03f)))
  }
  @Test fun `a long sentence stays speech to its end`() {
    val gate = Gate()
    gate.run(.001f, 20)
    // Speech has short breaks, which bring the level back down.
    for (word in 1..20) {
      assertTrue(gate.run(.05f, 4) == 4)
      assertTrue(gate.run(.002f, 2) == 2)
    }
  }
  @Test fun `it rests again soon after`() {
    val gate = Gate()
    gate.run(.001f, 20)
    gate.run(.05f, 10)
    gate.run(.001f, 12)
    assertFalse(gate.open(noise(.001f)))
  }
}
