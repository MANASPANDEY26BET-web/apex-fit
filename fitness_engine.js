// Plan generator. Usage: const { buildPlan } = require('./fitness_engine'); buildPlan(user, data)
// user = { age, sex:'male'|'female', heightCm, weightKg, goal:'loss'|'gain',
//          kgPerMonth (rate) OR targetWeightKg + days, workoutMinutes, diet:'veg'|'nonveg',
//          level:'beginner'|'intermediate', medicalFlag:boolean }
function buildPlan(u, D) {
  const KCAL = D.meta.kcal_per_kg_body_fat, floor = D.safety_rules.min_daily_kcal[u.sex];
  const warnings = [];
  const bmr = 10*u.weightKg + 6.25*u.heightCm - 5*u.age + (u.sex === 'male' ? 5 : -161);
  const act = D.activity_from_daily_workout_minutes.find(a => u.workoutMinutes <= a.max_minutes);
  const tdee = bmr * act.multiplier;
  const bmi = u.weightKg / Math.pow(u.heightCm/100, 2);

  // requested rate
  let kgPerMonth = u.kgPerMonth;
  let totalKg = null;
  if (u.targetWeightKg != null && u.days) {
    totalKg = Math.abs(u.weightKg - u.targetWeightKg);
    kgPerMonth = totalKg / u.days * 30;
  }
  kgPerMonth = Math.max(0.5, +kgPerMonth.toFixed(2));
  if (u.medicalFlag) warnings.push('Please consult a doctor before starting. A gentle plan is applied.');
  if (u.age < 18) warnings.push('Under 18: consult a doctor. Loss is capped at 0.5 kg per week.');

  let cap = Infinity;
  if (u.goal === 'loss') {
    if (u.medicalFlag) cap = 2;
    if (u.age < 18) cap = Math.min(cap, 2.15);
    if (u.age > 60) { cap = Math.min(cap, 2); warnings.push('Age above 60: loss capped at 2 kg per month.'); }
    const minWeight = 18.5 * Math.pow(u.heightCm/100, 2);
    if (u.targetWeightKg != null && u.targetWeightKg < minWeight) warnings.push(`Target is below a healthy BMI of 18.5 (about ${minWeight.toFixed(1)} kg).`);
  }
  const reqKg = Math.min(kgPerMonth, cap);
  const tiers = u.goal === 'loss' ? D.loss_tiers : D.gain_tiers;
  const tier = tiers.find(t => reqKg <= t.kg_per_month) || tiers[tiers.length-1];

  let calories, burn = 0, achievable = reqKg, protein;
  if (u.goal === 'loss') {
    const need = reqKg*KCAL/30;
    burn = Math.min(700, need * tier.exercise_share_of_deficit);
    let dietDef = need - burn; calories = tdee - dietDef;
    if (calories < floor) { calories = floor; dietDef = tdee - floor; burn = Math.min(700, Math.max(0, need - dietDef)); }
    achievable = +((dietDef + burn) * 30 / KCAL).toFixed(1);
    if (achievable < reqKg - 0.2) {
      warnings.push(`This speed is not safely possible. The safest achievable loss is about ${achievable} kg per month.`);
    }
    if (kgPerMonth > D.safety_rules.max_general_loss_kg_per_month) warnings.push('Losing more than 4 kg per month is not recommended. A longer timeline is advised.');
    protein = tier.protein_g_per_kg * u.weightKg;
  } else {
    calories = tdee + tier.applied_surplus_kcal;
    protein = tier.protein_g_per_kg * u.weightKg;
  }
  calories = Math.round(calories/10)*10; burn = Math.round(burn/10)*10;

  const recommendedDays = (totalKg && achievable > 0) ? Math.ceil(totalKg / achievable * 30) : null;
  const band = D.sample_day_plans_by_calories;
  const keys = Object.keys(band).map(Number).sort((a,b)=>a-b);
  const nearest = keys.reduce((p,c)=> Math.abs(c-calories) < Math.abs(p-calories) ? c : p);
  const exKey = u.goal === 'loss' ? D.exercise_plans.loss[tier.tier][u.level] : D.exercise_plans.gain[u.level];

  return {
    bmi: +bmi.toFixed(1), bmiLabel: D.bmi_categories.find(b => bmi >= b.min && bmi < b.max).label,
    bmr: Math.round(bmr), maintenanceKcal: Math.round(tdee/10)*10,
    dailyCalories: calories, extraExerciseBurnKcal: burn,
    proteinG: Math.round(protein), waterLitres: tier.water_litres,
    requestedKgPerMonth: kgPerMonth, achievableKgPerMonth: achievable, recommendedDays,
    tier: tier.label || tier.message, tierMessage: tier.message,
    workout: { daysPerWeek: tier.workout_days_per_week || tier.strength_days_per_week, cardioMinPerDay: tier.cardio_min_per_day, stepsPerDay: tier.steps_per_day, weeklySchedule: exKey },
    mealPlan: band[String(nearest)][u.diet], mealPlanBaseKcal: nearest,
    needsProteinTopUp: band[String(nearest)][u.diet].protein_g < protein * 0.8,
    warnings
  };
}
module.exports = { buildPlan };
