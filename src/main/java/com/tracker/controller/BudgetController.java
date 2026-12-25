package com.tracker.controller;

import com.tracker.model.FinancialRecord;
import com.tracker.model.MonthlySalary;
import com.tracker.repository.FinancialRecordRepository;
import com.tracker.repository.MonthlySalaryRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.*;
import java.util.stream.Collectors;

@Controller
@RequestMapping("/")
public class BudgetController {

    @Autowired
    private FinancialRecordRepository recordRepository;

    @Autowired
    private MonthlySalaryRepository salaryRepository;

    // ==========================================
    // 1. MONTHLY DASHBOARD & LOGGING PAGE
    // ==========================================
    @GetMapping
    public String getMonthlyDashboard(@RequestParam(required = false) Integer year,
                                      @RequestParam(required = false) Integer month,
                                      @RequestParam(required = false) Long editId,
                                      Model model) {

        LocalDate targetDate = LocalDate.now();
        if (year != null && month != null) {
            targetDate = LocalDate.of(year, month, 1);
        }

        FinancialRecord formRecord = new FinancialRecord();
        if (editId != null) {
            formRecord = recordRepository.findById(editId).orElse(new FinancialRecord());
            if (formRecord.getId() != null) {
                targetDate = formRecord.getRecordDate();
            }
        }

        int currentYear = targetDate.getYear();
        int currentMonth = targetDate.getMonthValue();

        List<FinancialRecord> records = recordRepository.findByYearAndMonth(currentYear, currentMonth);
        MonthlySalary monthlySalary = salaryRepository.findByBudgetYearAndBudgetMonth(currentYear, currentMonth)
                .orElse(new MonthlySalary(currentYear, currentMonth, 0.0));

        double totalExpenses = records.stream().filter(r -> "Expense".equalsIgnoreCase(r.getType())).mapToDouble(FinancialRecord::getAmount).sum();
        double totalInvestments = records.stream().filter(r -> "Investment".equalsIgnoreCase(r.getType())).mapToDouble(FinancialRecord::getAmount).sum();
        double totalLoanPayments = records.stream().filter(r -> "Loan Payment".equalsIgnoreCase(r.getType())).mapToDouble(FinancialRecord::getAmount).sum();
        double totalLoanRepayments = records.stream().filter(r -> "Loan Repayment".equalsIgnoreCase(r.getType())).mapToDouble(FinancialRecord::getAmount).sum();
        double totalPending = records.stream().filter(r -> "Pending".equalsIgnoreCase(r.getStatus())).mapToDouble(FinancialRecord::getAmount).sum();

        double salaryAmount = monthlySalary.getSalaryAmount();
        double remainingSalary = salaryAmount - (totalExpenses + totalInvestments + totalLoanPayments + totalLoanRepayments);

        String spendingInsight = "Set your salary baseline to track monthly efficiency parameters.";
        if (salaryAmount > 0) {
            double debtRatio = ((totalLoanPayments + totalLoanRepayments) / salaryAmount) * 100;
            if (debtRatio > 40) {
                spendingInsight = "Alert: Debt obligations are consuming " + String.format("%.1f", debtRatio) + "% of monthly income.";
            } else {
                double savingsRate = (totalInvestments / salaryAmount) * 100;
                spendingInsight = "Monthly allocations are balanced. Savings/Investment rate sits at " + String.format("%.1f", savingsRate) + "%.";
            }
        }

        model.addAttribute("records", records);
        model.addAttribute("totalExpenses", totalExpenses);
        model.addAttribute("totalInvestments", totalInvestments);
        model.addAttribute("totalLoanPayments", totalLoanPayments);
        model.addAttribute("totalLoanRepayments", totalLoanRepayments);
        model.addAttribute("totalPending", totalPending);
        model.addAttribute("monthlySalary", salaryAmount);
        model.addAttribute("remainingSalary", remainingSalary);

        model.addAttribute("selectedYear", currentYear);
        model.addAttribute("selectedMonth", currentMonth);
        model.addAttribute("insight", spendingInsight);
        model.addAttribute("newRecord", formRecord);

        return "dashboard";
    }

    // ==========================================
    // 2. DEDICATED ANNUAL REPORTING PAGE
    // ==========================================
    @GetMapping("/annual")
    public String getAnnualReport(@RequestParam(required = false) Integer year, Model model) {
        int targetYear = (year != null) ? year : LocalDate.now().getYear();

        List<FinancialRecord> yearlyRecords = recordRepository.findByYear(targetYear);
        List<MonthlySalary> yearlySalaries = salaryRepository.findByBudgetYear(targetYear);

        double yearlySalarySum = yearlySalaries.stream().mapToDouble(MonthlySalary::getSalaryAmount).sum();
        double yearlyExpensesSum = yearlyRecords.stream().filter(r -> "Expense".equalsIgnoreCase(r.getType())).mapToDouble(FinancialRecord::getAmount).sum();
        double yearlyInvestmentsSum = yearlyRecords.stream().filter(r -> "Investment".equalsIgnoreCase(r.getType())).mapToDouble(FinancialRecord::getAmount).sum();
        double yearlyLoanPaymentsSum = yearlyRecords.stream().filter(r -> "Loan Payment".equalsIgnoreCase(r.getType())).mapToDouble(FinancialRecord::getAmount).sum();
        double yearlyLoanRepaymentsSum = yearlyRecords.stream().filter(r -> "Loan Repayment".equalsIgnoreCase(r.getType())).mapToDouble(FinancialRecord::getAmount).sum();
        double yearlyTotalOutflow = yearlyExpensesSum + yearlyInvestmentsSum + yearlyLoanPaymentsSum + yearlyLoanRepaymentsSum;

        // Collated yearly sum per item description
        Map<String, Double> collatedYearlyItemTotals = yearlyRecords.stream()
                .collect(Collectors.groupingBy(FinancialRecord::getExpenseName, Collectors.summingDouble(FinancialRecord::getAmount)))
                .entrySet().stream()
                .sorted(Map.Entry.<String, Double>comparingByValue().reversed())
                .collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue, (e1, e2) -> e1, LinkedHashMap::new));

        Map<String, String> itemTypesMap = yearlyRecords.stream()
                .collect(Collectors.toMap(FinancialRecord::getExpenseName, FinancialRecord::getType, (e1, e2) -> e1));

        // Advisory Algorithm
        List<String> healthSuggestions = new ArrayList<>();
        int healthScore = 0;

        if (yearlySalarySum > 0) {
            double invRate = (yearlyInvestmentsSum / yearlySalarySum) * 100;
            double debtRate = ((yearlyLoanPaymentsSum + yearlyLoanRepaymentsSum) / yearlySalarySum) * 100;
            double expRate = (yearlyExpensesSum / yearlySalarySum) * 100;

            if (invRate >= 20.0) {
                healthScore++;
                healthSuggestions.add("🟢 <strong>Strong Investment Velocity</strong>: You invested " + String.format("%.1f", invRate) + "% of annual income. Excellent momentum!");
            } else {
                healthSuggestions.add("🟡 <strong>Boost Investments</strong>: Investment rate is " + String.format("%.1f", invRate) + "%. Aim to increase SIPs/Mutual funds toward 20–30%.");
            }

            if (debtRate <= 35.0) {
                healthScore++;
                healthSuggestions.add("🟢 <strong>Healthy Debt Control</strong>: Debt/EMI consumes " + String.format("%.1f", debtRate) + "% of income (within safe <35% limit).");
            } else {
                healthSuggestions.add("🔴 <strong>High Debt Exposure</strong>: Loans consume " + String.format("%.1f", debtRate) + "% of annual income. Consider extra prepayments.");
            }

            if (expRate <= 50.0) {
                healthScore++;
                healthSuggestions.add("🟢 <strong>Disciplined Living Expenses</strong>: Expenses well-managed at " + String.format("%.1f", expRate) + "% of earnings.");
            } else {
                healthSuggestions.add("🟡 <strong>Expense Optimization</strong>: Living expenses take " + String.format("%.1f", expRate) + "% of income. Review top recurring items.");
            }
        } else {
            healthSuggestions.add("ℹ️ Enter monthly salary baselines on the Monthly Dashboard to generate automated advisory scores.");
        }

        String healthVerdict = (healthScore == 3) ? "ON TRACK 🚀" : ((healthScore == 2) ? "NEEDS MINOR TWEAKS ⚖️" : "NEEDS ATTENTION ⚠️");
        String verdictBadgeClass = (healthScore == 3) ? "bg-success" : ((healthScore == 2) ? "bg-warning text-dark" : "bg-danger");

        model.addAttribute("selectedYear", targetYear);
        model.addAttribute("collatedYearlyItemTotals", collatedYearlyItemTotals);
        model.addAttribute("itemTypesMap", itemTypesMap);
        model.addAttribute("yearlySalarySum", yearlySalarySum);
        model.addAttribute("yearlyExpensesSum", yearlyExpensesSum);
        model.addAttribute("yearlyInvestmentsSum", yearlyInvestmentsSum);
        model.addAttribute("yearlyLoanSum", yearlyLoanPaymentsSum + yearlyLoanRepaymentsSum);
        model.addAttribute("yearlyTotalOutflow", yearlyTotalOutflow);
        model.addAttribute("yearlyNetRunway", yearlySalarySum - yearlyTotalOutflow);
        model.addAttribute("healthSuggestions", healthSuggestions);
        model.addAttribute("healthVerdict", healthVerdict);
        model.addAttribute("verdictBadgeClass", verdictBadgeClass);

        return "annual";
    }

    // ==========================================
    // ACTION ENDPOINTS
    // ==========================================
    @PostMapping("/add")
    public String addOrUpdateRecord(@ModelAttribute FinancialRecord record, @RequestParam String customDate) {
        if (customDate != null && !customDate.isEmpty()) {
            record.setRecordDate(LocalDate.parse(customDate + "-01"));
        } else if (record.getRecordDate() == null) {
            record.setRecordDate(LocalDate.now());
        }
        recordRepository.save(record);
        return "redirect:/?year=" + record.getRecordDate().getYear() + "&month=" + record.getRecordDate().getMonthValue();
    }

    @PostMapping("/salary")
    public String updateSalary(@RequestParam int year, @RequestParam int month, @RequestParam Double salaryAmount) {
        MonthlySalary salary = salaryRepository.findByBudgetYearAndBudgetMonth(year, month)
                .orElse(new MonthlySalary(year, month, 0.0));
        salary.setSalaryAmount(salaryAmount);
        salaryRepository.save(salary);
        return "redirect:/?year=" + year + "&month=" + month;
    }

    @PostMapping("/copy-previous")
    public String copyPreviousMonthRecords(@RequestParam int year, @RequestParam int month) {
        LocalDate currentTarget = LocalDate.of(year, month, 1);
        LocalDate prevTarget = currentTarget.minusMonths(1);

        List<FinancialRecord> prevRecords = recordRepository.findByYearAndMonth(prevTarget.getYear(), prevTarget.getMonthValue());

        for (FinancialRecord prev : prevRecords) {
            FinancialRecord newRecord = new FinancialRecord();
            newRecord.setExpenseName(prev.getExpenseName());
            newRecord.setAmount(prev.getAmount());
            newRecord.setBank(prev.getBank());
            newRecord.setType(prev.getType());
            newRecord.setStatus("Pending");
            newRecord.setFundName(prev.getFundName());
            newRecord.setRecordDate(currentTarget);
            recordRepository.save(newRecord);
        }

        MonthlySalary currentSalary = salaryRepository.findByBudgetYearAndBudgetMonth(year, month).orElse(null);
        if (currentSalary == null || currentSalary.getSalaryAmount() == 0.0) {
            salaryRepository.findByBudgetYearAndBudgetMonth(prevTarget.getYear(), prevTarget.getMonthValue())
                    .ifPresent(prevSal -> {
                        MonthlySalary newSalary = (currentSalary != null) ? currentSalary : new MonthlySalary(year, month, 0.0);
                        newSalary.setSalaryAmount(prevSal.getSalaryAmount());
                        salaryRepository.save(newSalary);
                    });
        }

        return "redirect:/?year=" + year + "&month=" + month;
    }

    @GetMapping("/delete/{id}")
    public String deleteRecord(@PathVariable Long id) {
        FinancialRecord record = recordRepository.findById(id).orElse(null);
        if (record != null) {
            int y = record.getRecordDate().getYear();
            int m = record.getRecordDate().getMonthValue();
            recordRepository.delete(record);
            return "redirect:/?year=" + y + "&month=" + m;
        }
        return "redirect:/";
    }
}